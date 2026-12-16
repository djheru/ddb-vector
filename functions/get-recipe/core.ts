import { DynamoDBClient, GetItemCommand } from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { logInfo, requireEnv } from "../shared/http";
import { toRecipeView } from "../shared/recipe-view";
import { notFoundFailure, success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { UUID_PATTERN } from "../shared/types";

const dynamodb = new DynamoDBClient({});

export const getRecipe = async (
  recipeId: unknown,
): Promise<CoreResult<Record<string, unknown>>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }

  const output = await dynamodb.send(
    new GetItemCommand({
      TableName: requireEnv("TABLE_NAME"),
      Key: { recipeId: { S: recipeId } },
      // The page that follows a save reads the recipe again at once.
      ConsistentRead: true,
    }),
  );

  if (!output.Item) {
    logInfo("recipe not found", { recipeId });
    return notFoundFailure("Recipe not found");
  }

  // GetItem returns the stored vector; the view removes it, so it never
  // reaches the client.
  const recipe = toRecipeView(unmarshall(output.Item));

  logInfo("recipe fetched", { recipeId });
  return success(recipe);
};
