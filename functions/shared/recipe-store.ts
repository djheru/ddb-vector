import { setTimeout as delay } from "node:timers/promises";
import { BatchGetItemCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { requireEnv } from "./http";
import { RECIPE_READ_PROJECTION, toRecipeView } from "./recipe-view";

const dynamodb = new DynamoDBClient({});

const MAX_BATCH_ATTEMPTS = 4;
const RETRY_BASE_DELAY_MS = 40;

/**
 * Reads recipes by id and returns their response views in the order of
 * `recipeIds`. An id with no item is left out: the recipe was deleted after
 * the caller found the id. The projection never loads the embedding.
 *
 * `recipeIds` must hold at most 100 distinct ids (the BatchGetItem limit).
 * The page size bound of 50 keeps every caller inside it.
 *
 * `consistent` asks for the current state of each item. It costs twice the
 * read capacity, so only a list that follows a person's own write sets it.
 */
export const readRecipes = async (
  recipeIds: string[],
  options: { consistent?: boolean } = {},
): Promise<Record<string, unknown>[]> => {
  if (recipeIds.length === 0) return [];
  const tableName = requireEnv("TABLE_NAME");
  const found = new Map<string, Record<string, unknown>>();
  let keys: Record<string, AttributeValue>[] = recipeIds.map((recipeId) => ({
    recipeId: { S: recipeId },
  }));

  for (let attempt = 0; attempt < MAX_BATCH_ATTEMPTS && keys.length > 0; attempt += 1) {
    // DynamoDB returns unprocessed keys when it throttles a batch read.
    if (attempt > 0) await delay(RETRY_BASE_DELAY_MS * 2 ** attempt);
    const output = await dynamodb.send(
      new BatchGetItemCommand({
        RequestItems: {
          [tableName]: {
            Keys: keys,
            ...RECIPE_READ_PROJECTION,
            ...(options.consistent && { ConsistentRead: true }),
          },
        },
      }),
    );
    for (const item of output.Responses?.[tableName] ?? []) {
      const recipe = unmarshall(item);
      found.set(recipe.recipeId as string, recipe);
    }
    keys = output.UnprocessedKeys?.[tableName]?.Keys ?? [];
  }
  if (keys.length > 0) {
    throw new Error(`BatchGetItem left ${keys.length} recipe keys unprocessed`);
  }

  return recipeIds.flatMap((recipeId) => {
    const recipe = found.get(recipeId);
    return recipe ? [toRecipeView(recipe)] : [];
  });
};
