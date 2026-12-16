import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import type { UserCaller } from "../shared/caller";
import {
  COMMUNITY_KEY_FIELDS,
  OWNED_RECIPE_SORT_PREFIX,
  userPartition,
} from "../shared/community";
import { logInfo, requireEnv } from "../shared/http";
import { decodeStartKey, encodeCursor, parsePageSize } from "../shared/pagination";
import { readRecipes } from "../shared/recipe-store";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";

const dynamodb = new DynamoDBClient({});

export interface ListMyRecipesParams {
  pageSize?: unknown;
  cursor?: unknown;
}

export interface ListMyRecipesOutput {
  items: Record<string, unknown>[];
  nextCursor?: string;
}

export const listMyRecipes = async (
  params: ListMyRecipesParams,
  caller: UserCaller,
): Promise<CoreResult<ListMyRecipesOutput>> => {
  const pageSize = parsePageSize(params.pageSize);
  if (!pageSize.ok) return pageSize;

  const partition = userPartition(caller.userId);
  let exclusiveStartKey: Record<string, AttributeValue> | undefined;
  if (params.cursor !== undefined) {
    const decoded = decodeStartKey(params.cursor, COMMUNITY_KEY_FIELDS);
    // A cursor is valid only for the user that it was issued for.
    if (
      !decoded ||
      decoded.pk?.S !== partition ||
      !decoded.sk?.S?.startsWith(OWNED_RECIPE_SORT_PREFIX)
    ) {
      return validationFailure("cursor is not valid");
    }
    exclusiveStartKey = decoded;
  }

  // The pointers give the page. Recipe ids are UUID version 7, so descending
  // sort key order is newest first. The recipes come from the recipes table.
  const output = await dynamodb.send(
    new QueryCommand({
      TableName: requireEnv("COMMUNITY_TABLE_NAME"),
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
      ExpressionAttributeValues: {
        ":pk": { S: partition },
        ":prefix": { S: OWNED_RECIPE_SORT_PREFIX },
      },
      ProjectionExpression: "recipeId",
      // The list must show the recipe that the person created a moment ago.
      ConsistentRead: true,
      ScanIndexForward: false,
      Limit: pageSize.value,
      ...(exclusiveStartKey && { ExclusiveStartKey: exclusiveStartKey }),
    }),
  );

  const recipeIds = (output.Items ?? []).flatMap((item) =>
    item.recipeId?.S ? [item.recipeId.S] : [],
  );
  // A pointer whose recipe is gone gives no item: readRecipes leaves it out.
  // The read is consistent: a recipe from a moment ago has a pointer, and an
  // eventually consistent read could still miss the recipe itself.
  const items = await readRecipes(recipeIds, { consistent: true });

  logInfo("own recipes listed", { count: items.length, pointers: recipeIds.length });
  return success({
    items,
    ...(output.LastEvaluatedKey && { nextCursor: encodeCursor(output.LastEvaluatedKey) }),
  });
};
