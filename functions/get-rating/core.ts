import { DynamoDBClient, GetItemCommand } from "@aws-sdk/client-dynamodb";
import type { UserCaller } from "../shared/caller";
import { ratingSortKey, recipePartition } from "../shared/community";
import { requireEnv } from "../shared/http";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { UUID_PATTERN } from "../shared/types";

const dynamodb = new DynamoDBClient({});

export interface MyRatingOutput {
  recipeId: string;
  rating?: number;
}

export const getMyRating = async (
  recipeId: unknown,
  caller: UserCaller,
): Promise<CoreResult<MyRatingOutput>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }

  const output = await dynamodb.send(
    new GetItemCommand({
      TableName: requireEnv("COMMUNITY_TABLE_NAME"),
      Key: { pk: { S: recipePartition(recipeId) }, sk: { S: ratingSortKey(caller.userId) } },
      ProjectionExpression: "rating",
      // The page reads the rating again right after the person changes it.
      ConsistentRead: true,
    }),
  );

  const stored = output.Item?.rating?.N;
  return success({ recipeId, ...(stored !== undefined && { rating: Number(stored) }) });
};
