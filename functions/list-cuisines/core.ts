import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { logInfo, requireEnv } from "../shared/http";
import { success } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { ENTITY_TYPE_RECIPE } from "../shared/types";

const dynamodb = new DynamoDBClient({});

/**
 * One count reads every entry of the list index. An execution environment
 * keeps the result for this time, so a busy site reads the index about once a
 * minute for each environment. A new cuisine can take this long to appear.
 */
const CUISINE_COUNTS_TTL_MS = 60_000;

export interface CuisineCount {
  cuisine: string;
  count: number;
}

export interface ListCuisinesOutput {
  items: CuisineCount[];
}

interface CachedCounts {
  readAt: number;
  items: CuisineCount[];
}

let cached: CachedCounts | undefined;

const byCuisine = (a: CuisineCount, b: CuisineCount): number => {
  if (a.cuisine === b.cuisine) return 0;
  return a.cuisine < b.cuisine ? -1 : 1;
};

/** Queries the whole recipe partition of the list index. The index projects `cuisine`. */
const countCuisines = async (): Promise<{ items: CuisineCount[]; queries: number }> => {
  const counts = new Map<string, number>();
  let startKey: Record<string, AttributeValue> | undefined;
  let queries = 0;
  do {
    const output = await dynamodb.send(
      new QueryCommand({
        TableName: requireEnv("TABLE_NAME"),
        IndexName: requireEnv("LIST_INDEX_NAME"),
        KeyConditionExpression: "entityType = :entityType",
        ExpressionAttributeValues: { ":entityType": { S: ENTITY_TYPE_RECIPE } },
        ProjectionExpression: "cuisine",
        ...(startKey && { ExclusiveStartKey: startKey }),
      }),
    );
    queries += 1;
    for (const item of output.Items ?? []) {
      const cuisine = item.cuisine?.S;
      if (cuisine) counts.set(cuisine, (counts.get(cuisine) ?? 0) + 1);
    }
    startKey = output.LastEvaluatedKey;
  } while (startKey);

  const items = [...counts].map(([cuisine, count]) => ({ cuisine, count })).sort(byCuisine);
  return { items, queries };
};

/** The cuisines that the catalog holds, each with its number of recipes, in name order. */
export const listCuisines = async (): Promise<CoreResult<ListCuisinesOutput>> => {
  const now = Date.now();
  if (cached && now - cached.readAt < CUISINE_COUNTS_TTL_MS) {
    return success({ items: cached.items });
  }

  const { items, queries } = await countCuisines();
  cached = { readAt: now, items };
  logInfo("cuisines counted", {
    cuisines: items.length,
    recipes: items.reduce((total, { count }) => total + count, 0),
    queries,
  });
  return success({ items });
};
