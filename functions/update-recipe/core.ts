import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import type { Caller } from "../shared/caller";
import { ownsImageKey } from "../shared/caller";
import {
  buildEmbeddingText,
  generateEmbedding,
  isEmbeddingValidationError,
} from "../shared/embedding";
import { logError, logInfo, requireEnv } from "../shared/http";
import { deleteImage } from "../shared/images";
import {
  forbiddenFailure,
  notFoundFailure,
  success,
  validationFailure,
} from "../shared/results";
import type { CoreResult } from "../shared/results";
import { retryOnTransactionConflict } from "../shared/transactions";
import {
  conditionFailureItem,
  isConditionalCheckFailed,
  recipeToItem,
  UUID_PATTERN,
  validateRecipeInput,
} from "../shared/types";

const dynamodb = new DynamoDBClient({});

export interface UpdateRecipeOutput {
  recipeId: string;
  message: string;
}

export const updateRecipe = async (
  recipeId: unknown,
  input: unknown,
  caller: Caller,
): Promise<CoreResult<UpdateRecipeOutput>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }

  const validation = validateRecipeInput(input);
  if (!validation.ok) {
    return validationFailure(`Invalid recipe: ${validation.errors.join("; ")}`);
  }

  const recipe = validation.recipe;
  if (recipe.imageKey !== undefined && !ownsImageKey(caller, recipe.imageKey)) {
    return validationFailure("Invalid recipe: imageKey: must be an image that you uploaded");
  }

  let embedding: number[];
  try {
    embedding = await generateEmbedding(buildEmbeddingText(recipe));
  } catch (error) {
    if (isEmbeddingValidationError(error)) {
      logError("embedding rejected recipe text", error, { recipeId });
      return validationFailure("Recipe text could not be embedded");
    }
    throw error;
  }

  // The update replaces every editable attribute. The owner, the creation
  // time, and the rating totals are not in the expression, so they stay.
  const { recipeId: _key, ...editable } = recipeToItem(recipeId, recipe, embedding);
  const attributes: Record<string, AttributeValue> = {
    ...editable,
    updatedAt: { S: new Date().toISOString() },
  };
  const attributeNames = Object.keys(attributes);
  const removesImage = recipe.imageKey === undefined;
  const isUser = caller.kind === "user";

  let previousImageKey: string | undefined;
  try {
    // One conditional write. The condition is the existence check and the
    // owner check, so there is deliberately no read before the write.
    // A rating of this recipe can hold the item for a moment. The retry sends
    // the same write; the embedding is not computed again.
    const output = await retryOnTransactionConflict(() =>
      dynamodb.send(
        new UpdateItemCommand({
          TableName: requireEnv("TABLE_NAME"),
          Key: { recipeId: { S: recipeId } },
          UpdateExpression:
            `SET ${attributeNames.map((name) => `#${name} = :${name}`).join(", ")}` +
            (removesImage ? " REMOVE #imageKey" : ""),
          ConditionExpression: isUser
            ? "attribute_exists(recipeId) AND ownerId = :callerId"
            : "attribute_exists(recipeId)",
          ExpressionAttributeNames: {
            ...Object.fromEntries(attributeNames.map((name) => [`#${name}`, name])),
            ...(removesImage && { "#imageKey": "imageKey" }),
          },
          ExpressionAttributeValues: {
            ...Object.fromEntries(attributeNames.map((name) => [`:${name}`, attributes[name]!])),
            ...(isUser && { ":callerId": { S: caller.userId } }),
          },
          ReturnValues: "ALL_OLD",
          // A failed condition returns the item, if one exists. That tells a
          // missing recipe (404) from a recipe of another owner (403).
          ReturnValuesOnConditionCheckFailure: "ALL_OLD",
        }),
      ),
    );
    previousImageKey = output.Attributes?.imageKey?.S;
  } catch (error) {
    if (isConditionalCheckFailed(error)) {
      if (conditionFailureItem(error)) {
        logInfo("update refused: caller is not the owner", { recipeId });
        return forbiddenFailure("Only the owner can change this recipe");
      }
      logInfo("recipe not found for update", { recipeId });
      return notFoundFailure("Recipe not found");
    }
    throw error;
  }

  if (previousImageKey !== undefined && previousImageKey !== recipe.imageKey) {
    // The recipe is already correct. A failure here leaves one unused object.
    await deleteImage(previousImageKey).catch((error: unknown) => {
      logError("failed to delete the replaced image", error, { recipeId });
    });
  }

  logInfo("recipe updated", { recipeId, callerKind: caller.kind });
  return success({ recipeId, message: "Recipe updated" });
};
