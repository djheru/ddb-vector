import {
  DynamoDBClient,
  PutItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import type { Caller } from "../shared/caller";
import { ownsImageKey } from "../shared/caller";
import { ownedRecipeSortKey, userPartition } from "../shared/community";
import {
  buildEmbeddingText,
  generateEmbedding,
  isEmbeddingValidationError,
} from "../shared/embedding";
import { logError, logInfo, requireEnv } from "../shared/http";
import { uuidv7 } from "../shared/ids";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { recipeToItem, validateRecipeInput } from "../shared/types";

const dynamodb = new DynamoDBClient({});

export interface CreateRecipeOutput {
  recipeId: string;
  message: string;
}

export const createRecipe = async (
  input: unknown,
  caller: Caller,
): Promise<CoreResult<CreateRecipeOutput>> => {
  const validation = validateRecipeInput(input);
  if (!validation.ok) {
    return validationFailure(`Invalid recipe: ${validation.errors.join("; ")}`);
  }

  const recipe = validation.recipe;
  if (recipe.imageKey !== undefined && !ownsImageKey(caller, recipe.imageKey)) {
    return validationFailure("Invalid recipe: imageKey: must be an image that you uploaded");
  }

  // Version 7 ids sort by creation time, so the owner's list is newest first.
  const recipeId = uuidv7();

  let embedding: number[];
  try {
    embedding = await generateEmbedding(buildEmbeddingText(recipe));
  } catch (error) {
    if (isEmbeddingValidationError(error)) {
      logError("embedding rejected recipe text", error);
      return validationFailure("Recipe text could not be embedded");
    }
    throw error;
  }

  const now = new Date().toISOString();
  const recipePut = {
    TableName: requireEnv("TABLE_NAME"),
    Item: {
      ...recipeToItem(recipeId, recipe, embedding),
      createdAt: { S: now },
      updatedAt: { S: now },
      ratingCount: { N: "0" },
      ratingSum: { N: "0" },
      ...(caller.kind === "user" && {
        ownerId: { S: caller.userId },
        ownerName: { S: caller.displayName },
      }),
    },
    // Conditional put: paranoia against an id collision costs nothing.
    ConditionExpression: "attribute_not_exists(recipeId)",
  };

  if (caller.kind === "user") {
    // The recipe and the pointer that lists it under its owner are written
    // together or not at all.
    await dynamodb.send(
      new TransactWriteItemsCommand({
        TransactItems: [
          { Put: recipePut },
          {
            Put: {
              TableName: requireEnv("COMMUNITY_TABLE_NAME"),
              Item: {
                pk: { S: userPartition(caller.userId) },
                sk: { S: ownedRecipeSortKey(recipeId) },
                recipeId: { S: recipeId },
                createdAt: { S: now },
              },
            },
          },
        ],
      }),
    );
  } else {
    await dynamodb.send(new PutItemCommand(recipePut));
  }

  logInfo("recipe created", { recipeId, callerKind: caller.kind });
  return success({ recipeId, message: "Recipe created" });
};
