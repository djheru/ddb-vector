import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { logInfo, requireEnv } from "../shared/http";
import { decodeStartKey, encodeCursor, parsePageSize } from "../shared/pagination";
import { readRecipes } from "../shared/recipe-store";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { ENTITY_TYPE_RECIPE } from "../shared/types";

const dynamodb = new DynamoDBClient({});

/**
 * A list cursor is the marshalled LastEvaluatedKey of the list GSI: exactly
 * the table key plus both index keys, all strings.
 */
const CURSOR_KEY_FIELDS = ["recipeId", "entityType", "name"] as const;

export interface ListRecipesParams {
  pageSize?: unknown;
  cursor?: unknown;
}

export interface ListRecipesOutput {
  items: Record<string, unknown>[];
  nextCursor?: string;
}

export const listRecipes = async (
  params: ListRecipesParams,
): Promise<CoreResult<ListRecipesOutput>> => {
  const pageSize = parsePageSize(params.pageSize);
  if (!pageSize.ok) return pageSize;

  let exclusiveStartKey: Record<string, AttributeValue> | undefined;
  if (params.cursor !== undefined) {
    const decoded = decodeStartKey(params.cursor, CURSOR_KEY_FIELDS);
    // A start key outside the queried partition makes DynamoDB fail the query.
    if (!decoded || decoded.entityType?.S !== ENTITY_TYPE_RECIPE) {
      return validationFailure("cursor is not valid");
    }
    exclusiveStartKey = decoded;
  }

  // The index gives the page: name order and the cursor. It does not project
  // the image, the owner, or the ratings, and a vector-indexed table allows
  // one index change per deployment. So the items come from the table.
  const output = await dynamodb.send(
    new QueryCommand({
      TableName: requireEnv("TABLE_NAME"),
      IndexName: requireEnv("LIST_INDEX_NAME"),
      KeyConditionExpression: "entityType = :entityType",
      ExpressionAttributeValues: { ":entityType": { S: ENTITY_TYPE_RECIPE } },
      ProjectionExpression: "recipeId",
      Limit: pageSize.value,
      ScanIndexForward: true,
      ...(exclusiveStartKey && { ExclusiveStartKey: exclusiveStartKey }),
    }),
  );

  const recipeIds = (output.Items ?? []).flatMap((item) =>
    item.recipeId?.S ? [item.recipeId.S] : [],
  );
  const items = await readRecipes(recipeIds);

  logInfo("recipes listed", {
    pageSize: pageSize.value,
    count: items.length,
    hasMore: Boolean(output.LastEvaluatedKey),
  });
  return success({
    items,
    ...(output.LastEvaluatedKey && { nextCursor: encodeCursor(output.LastEvaluatedKey) }),
  });
};
