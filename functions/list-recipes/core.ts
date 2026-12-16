import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { logInfo, requireEnv } from "../shared/http";
import { decodeStartKey, encodeCursor, parsePageSize } from "../shared/pagination";
import { readRecipes } from "../shared/recipe-store";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { ENTITY_TYPE_RECIPE } from "../shared/types";
import { buildSearchCondition, parseSearchFilters } from "../search-recipes/filters";
import type { SearchCondition } from "../search-recipes/filters";

const dynamodb = new DynamoDBClient({});

/**
 * A list cursor is the marshalled LastEvaluatedKey of the list GSI: exactly
 * the table key plus both index keys, all strings.
 */
const CURSOR_KEY_FIELDS = ["recipeId", "entityType", "name"] as const;

/**
 * DynamoDB applies `Limit` before a filter, so one filtered query can return
 * fewer matches than it read. These two numbers bound the work of one request:
 * at most 10 queries of 100 index entries each.
 */
const FILTER_READ_BATCH = 100;
const FILTER_QUERIES_MAX = 10;

type StartKey = Record<string, AttributeValue>;

export interface ListRecipesParams {
  pageSize?: unknown;
  cursor?: unknown;
  /** The filters of the search, with the same rules. A list has no `cuisine` field. */
  cuisines?: unknown;
  excludeCuisines?: unknown;
  maxPrepTimeMinutes?: unknown;
  maxCookTimeMinutes?: unknown;
  minServings?: unknown;
}

export interface ListRecipesOutput {
  items: Record<string, unknown>[];
  nextCursor?: string;
}

interface IndexPage {
  recipeIds: string[];
  /** Where the next page starts. Absent at the end of the list. */
  nextKey?: StartKey;
  queries: number;
}

const KEY_CONDITION = "entityType = :entityType";
const ENTITY_TYPE_VALUE = { ":entityType": { S: ENTITY_TYPE_RECIPE } };

/** One query gives one page: with no filter, `Limit` is the page size. */
const readPage = async (pageSize: number, startKey: StartKey | undefined): Promise<IndexPage> => {
  const output = await dynamodb.send(
    new QueryCommand({
      TableName: requireEnv("TABLE_NAME"),
      IndexName: requireEnv("LIST_INDEX_NAME"),
      KeyConditionExpression: KEY_CONDITION,
      ExpressionAttributeValues: ENTITY_TYPE_VALUE,
      ProjectionExpression: "recipeId",
      Limit: pageSize,
      ScanIndexForward: true,
      ...(startKey && { ExclusiveStartKey: startKey }),
    }),
  );
  return {
    recipeIds: (output.Items ?? []).flatMap((item) => (item.recipeId?.S ? [item.recipeId.S] : [])),
    ...(output.LastEvaluatedKey && { nextKey: output.LastEvaluatedKey }),
    queries: 1,
  };
};

interface Match {
  recipeId: string;
  name: string;
}

/** The index key of a match: the position right after it in name order. */
const keyOf = ({ recipeId, name }: Match): StartKey => ({
  recipeId: { S: recipeId },
  entityType: { S: ENTITY_TYPE_RECIPE },
  name: { S: name },
});

/**
 * Reads the index until it has one match more than the page, the index ends,
 * or the request has done `FILTER_QUERIES_MAX` queries. The extra match tells
 * that a next page exists, so a full page never ends with an empty one. A
 * request that stops at the query bound returns a short page and the position
 * that it reached.
 */
const readFilteredPage = async (
  pageSize: number,
  startKey: StartKey | undefined,
  condition: SearchCondition,
): Promise<IndexPage> => {
  const matches: Match[] = [];
  let nextKey = startKey;
  let queries = 0;
  do {
    const output = await dynamodb.send(
      new QueryCommand({
        TableName: requireEnv("TABLE_NAME"),
        IndexName: requireEnv("LIST_INDEX_NAME"),
        KeyConditionExpression: KEY_CONDITION,
        FilterExpression: condition.SearchConditionExpression,
        ExpressionAttributeValues: { ...ENTITY_TYPE_VALUE, ...condition.ExpressionAttributeValues },
        // `name` is a reserved word.
        ProjectionExpression: "recipeId, #name",
        ExpressionAttributeNames: { "#name": "name" },
        Limit: FILTER_READ_BATCH,
        ScanIndexForward: true,
        ...(nextKey && { ExclusiveStartKey: nextKey }),
      }),
    );
    queries += 1;
    for (const item of output.Items ?? []) {
      if (item.recipeId?.S && item.name?.S) {
        matches.push({ recipeId: item.recipeId.S, name: item.name.S });
      }
    }
    nextKey = output.LastEvaluatedKey;
  } while (matches.length <= pageSize && nextKey && queries < FILTER_QUERIES_MAX);

  const page = matches.slice(0, pageSize);
  const lastOfPage = page.at(-1);
  if (matches.length > pageSize && lastOfPage) {
    return { recipeIds: page.map((match) => match.recipeId), nextKey: keyOf(lastOfPage), queries };
  }
  return {
    recipeIds: page.map((match) => match.recipeId),
    ...(nextKey && { nextKey }),
    queries,
  };
};

export const listRecipes = async (
  params: ListRecipesParams,
): Promise<CoreResult<ListRecipesOutput>> => {
  const pageSize = parsePageSize(params.pageSize);
  if (!pageSize.ok) return pageSize;

  const filters = parseSearchFilters({
    cuisines: params.cuisines,
    excludeCuisines: params.excludeCuisines,
    maxPrepTimeMinutes: params.maxPrepTimeMinutes,
    maxCookTimeMinutes: params.maxCookTimeMinutes,
    minServings: params.minServings,
  });
  if (!filters.ok) return filters;

  let exclusiveStartKey: StartKey | undefined;
  if (params.cursor !== undefined) {
    const decoded = decodeStartKey(params.cursor, CURSOR_KEY_FIELDS);
    // A start key outside the queried partition makes DynamoDB fail the query.
    if (!decoded || decoded.entityType?.S !== ENTITY_TYPE_RECIPE) {
      return validationFailure("cursor is not valid");
    }
    exclusiveStartKey = decoded;
  }

  // The index gives the page: name order, the filter attributes, and the
  // cursor. It does not project the image, the owner, or the ratings, and a
  // vector-indexed table allows one index change per deployment. So the items
  // come from the table.
  const condition = buildSearchCondition(filters.value);
  const page = condition
    ? await readFilteredPage(pageSize.value, exclusiveStartKey, condition)
    : await readPage(pageSize.value, exclusiveStartKey);
  const items = await readRecipes(page.recipeIds);

  logInfo("recipes listed", {
    pageSize: pageSize.value,
    count: items.length,
    hasMore: Boolean(page.nextKey),
    filtered: Boolean(condition),
    queries: page.queries,
  });
  return success({
    items,
    ...(page.nextKey && { nextCursor: encodeCursor(page.nextKey) }),
  });
};
