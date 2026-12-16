import {
  DynamoDBClient,
  GetItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import type { UserCaller } from "../shared/caller";
import { ratingSortKey, recipePartition } from "../shared/community";
import { logInfo, requireEnv } from "../shared/http";
import { summarizeRatings } from "../shared/recipe-view";
import { notFoundFailure, success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import {
  cancellationCodes,
  CONDITION_FAILED_CODE,
  isRecord,
  RATING_MAX,
  RATING_MIN,
  UUID_PATTERN,
} from "../shared/types";

const dynamodb = new DynamoDBClient({});

// A second attempt covers two parallel requests of the same user for the same
// recipe. More contention than that is not a real use of the API.
const RATING_WRITE_ATTEMPTS = 2;
const RATING_ITEM_INDEX = 0;
const RECIPE_ITEM_INDEX = 1;

export interface RatingOutput {
  recipeId: string;
  rating: number;
  ratingCount: number;
  ratingAverage: number;
}

const toOutput = (recipeId: string, rating: number, sum: number, count: number): RatingOutput => {
  // Totals below one rating can only come from stale or damaged data. The
  // caller's own rating is then the best true answer.
  const summary = summarizeRatings(sum, count);
  return {
    recipeId,
    rating,
    ratingCount: Math.max(summary.ratingCount, 1),
    ratingAverage: summary.ratingAverage ?? rating,
  };
};

export const rateRecipe = async (
  recipeId: unknown,
  input: unknown,
  caller: UserCaller,
): Promise<CoreResult<RatingOutput>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }
  const rating = isRecord(input) ? input.rating : undefined;
  if (
    typeof rating !== "number" ||
    !Number.isInteger(rating) ||
    rating < RATING_MIN ||
    rating > RATING_MAX
  ) {
    return validationFailure(`rating must be an integer in range ${RATING_MIN}-${RATING_MAX}`);
  }

  const recipesTable = requireEnv("TABLE_NAME");
  const communityTable = requireEnv("COMMUNITY_TABLE_NAME");
  const ratingKey = {
    pk: { S: recipePartition(recipeId) },
    sk: { S: ratingSortKey(caller.userId) },
  };

  for (let attempt = 0; attempt < RATING_WRITE_ATTEMPTS; attempt += 1) {
    // The new totals depend on the caller's earlier rating, so both reads
    // come first. They are independent and run together.
    const [storedRating, storedRecipe] = await Promise.all([
      dynamodb.send(
        new GetItemCommand({
          TableName: communityTable,
          Key: ratingKey,
          ProjectionExpression: "rating",
          ConsistentRead: true,
        }),
      ),
      dynamodb.send(
        new GetItemCommand({
          TableName: recipesTable,
          Key: { recipeId: { S: recipeId } },
          ProjectionExpression: "ratingSum, ratingCount",
          ConsistentRead: true,
        }),
      ),
    ]);
    if (!storedRecipe.Item) return notFoundFailure("Recipe not found");

    const previous = storedRating.Item?.rating?.N;
    const sum = Number(storedRecipe.Item.ratingSum?.N ?? 0);
    const count = Number(storedRecipe.Item.ratingCount?.N ?? 0);
    if (previous !== undefined && Number(previous) === rating) {
      return success(toOutput(recipeId, rating, sum, count));
    }

    const sumDelta = rating - Number(previous ?? 0);
    const countDelta = previous === undefined ? 1 : 0;
    try {
      // The rating and the recipe totals change together or not at all. The
      // put holds only if the stored rating is still the one that was read,
      // so two parallel requests cannot both count as a first rating.
      await dynamodb.send(
        new TransactWriteItemsCommand({
          TransactItems: [
            {
              Put: {
                TableName: communityTable,
                Item: {
                  ...ratingKey,
                  recipeId: { S: recipeId },
                  userId: { S: caller.userId },
                  rating: { N: String(rating) },
                  updatedAt: { S: new Date().toISOString() },
                },
                ...(previous === undefined
                  ? { ConditionExpression: "attribute_not_exists(pk)" }
                  : {
                      ConditionExpression: "rating = :previous",
                      ExpressionAttributeValues: { ":previous": { N: previous } },
                    }),
              },
            },
            {
              Update: {
                TableName: recipesTable,
                Key: { recipeId: { S: recipeId } },
                UpdateExpression: "ADD ratingSum :sumDelta, ratingCount :countDelta",
                ConditionExpression: "attribute_exists(recipeId)",
                ExpressionAttributeValues: {
                  ":sumDelta": { N: String(sumDelta) },
                  ":countDelta": { N: String(countDelta) },
                },
              },
            },
          ],
        }),
      );
    } catch (error) {
      const codes = cancellationCodes(error);
      if (codes?.[RECIPE_ITEM_INDEX] === CONDITION_FAILED_CODE) {
        return notFoundFailure("Recipe not found");
      }
      // The caller's rating changed after the read: read again and retry.
      if (codes?.[RATING_ITEM_INDEX] === CONDITION_FAILED_CODE) continue;
      throw error;
    }

    logInfo("recipe rated", { recipeId, rating, replaced: previous !== undefined });
    return success(toOutput(recipeId, rating, sum + sumDelta, count + countDelta));
  }

  throw new Error(`Rating of recipe ${recipeId} changed during ${RATING_WRITE_ATTEMPTS} attempts`);
};
