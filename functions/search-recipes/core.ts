import { DynamoDBClient, SearchVectorsCommand } from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { generateEmbedding, isEmbeddingValidationError } from "../shared/embedding";
import { logError, logInfo, requireEnv } from "../shared/http";
import {
  decodeCursor,
  encodeCursor,
  isSearchCursor,
  searchFingerprint,
} from "../shared/pagination";
import { imageUrlFor, summarizeRatings } from "../shared/recipe-view";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import {
  CURSOR_MAX_LENGTH,
  QUERY_MAX_LENGTH,
  QUERY_MIN_LENGTH,
  SEARCH_CANDIDATE_POOL_SIZE,
  TOP_K_DEFAULT,
  TOP_K_MAX,
  TOP_K_MIN,
} from "../shared/types";
import type { SearchFilters } from "../shared/types";
import { buildSearchCondition, parseSearchFilters } from "./filters";

const dynamodb = new DynamoDBClient({});

const DEFAULT_SIMILARITY_THRESHOLD = 0.15;
const SIMILARITY_DECIMAL_PLACES = 4;
const ROUNDING_FACTOR = 10 ** SIMILARITY_DECIMAL_PLACES;

const round = (value: number): number => Math.round(value * ROUNDING_FACTOR) / ROUNDING_FACTOR;

export interface SearchResultShape {
  recipeId: string;
  name: string;
  cuisine?: string;
  description?: string;
  dietary?: string[];
  prepTimeMinutes?: number;
  cookTimeMinutes?: number;
  servings?: number;
  imageKey?: string;
  imageUrl?: string;
  ownerName?: string;
  ratingCount: number;
  ratingAverage?: number;
  similarity: number;
  distance: number;
}

/**
 * The stored attributes that a search reads. A result copies most of them
 * unchanged. `imageKey` also gives `imageUrl`, and `ratingSum` with
 * `ratingCount` gives `ratingAverage`.
 */
interface StoredSearchItem {
  recipeId: string;
  name: string;
  cuisine?: string;
  description?: string;
  dietary?: string[];
  prepTimeMinutes?: number;
  cookTimeMinutes?: number;
  servings?: number;
  imageKey?: string;
  ownerName?: string;
  ratingCount?: number;
  ratingSum?: number;
}

// `satisfies` makes the compiler reject a missing key and an extra key, so the
// projection always matches `StoredSearchItem`. A missing attribute would
// not fail at run time: DynamoDB omits it and the response field is undefined.
const PROJECTED_ATTRIBUTES = Object.keys({
  recipeId: true,
  name: true,
  cuisine: true,
  description: true,
  dietary: true,
  prepTimeMinutes: true,
  cookTimeMinutes: true,
  servings: true,
  imageKey: true,
  ownerName: true,
  ratingCount: true,
  ratingSum: true,
} satisfies Record<keyof StoredSearchItem, true>);

/**
 * Returns only the attributes that a search result uses. Each name has a `#`
 * alias because `name` is a DynamoDB reserved word. The projection makes the
 * response smaller. It does not change `VectorSearchRequestBytes`.
 */
const SEARCH_PROJECTION = {
  ProjectionExpression: PROJECTED_ATTRIBUTES.map((attribute) => `#${attribute}`).join(", "),
  ExpressionAttributeNames: Object.fromEntries(
    PROJECTED_ATTRIBUTES.map((attribute) => [`#${attribute}`, attribute]),
  ),
};

/** The response returns each filter that the caller supplied, lists normalized. */
export interface SearchRecipesOutput extends SearchFilters {
  query: string;
  results: SearchResultShape[];
  nextCursor?: string;
}

export const searchRecipes = async (
  request: Record<string, unknown>,
): Promise<CoreResult<SearchRecipesOutput>> => {
  const { query, topK, cursor } = request;
  if (
    typeof query !== "string" ||
    query.length < QUERY_MIN_LENGTH ||
    query.length > QUERY_MAX_LENGTH
  ) {
    return validationFailure(
      `query must be a string of ${QUERY_MIN_LENGTH}-${QUERY_MAX_LENGTH} characters`,
    );
  }
  const parsedFilters = parseSearchFilters(request);
  if (!parsedFilters.ok) return parsedFilters;
  const filters = parsedFilters.value;
  if (topK !== undefined && (typeof topK !== "number" || !Number.isInteger(topK))) {
    return validationFailure("topK must be an integer");
  }
  const clampedTopK = Math.min(TOP_K_MAX, Math.max(TOP_K_MIN, topK ?? TOP_K_DEFAULT));

  // The engine has no native pagination: every request fetches the full
  // candidate pool (engine cap) and slices it at a cursor offset. The cursor
  // carries a fingerprint binding it to this exact query and filters.
  const fingerprint = searchFingerprint(query, filters);
  let offset = 0;
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length > CURSOR_MAX_LENGTH) {
      return validationFailure("cursor is not valid");
    }
    const decoded = decodeCursor(cursor);
    if (!isSearchCursor(decoded)) return validationFailure("cursor is not valid");
    if (decoded.fingerprint !== fingerprint) {
      return validationFailure("cursor does not match this query");
    }
    offset = decoded.offset;
  }

  // Same model and dimensions as write time; this invariant is what makes
  // the search meaningful.
  let queryVector: number[];
  try {
    queryVector = await generateEmbedding(query);
  } catch (error) {
    if (isEmbeddingValidationError(error)) {
      logError("embedding rejected search query", error);
      return validationFailure("Query could not be embedded");
    }
    throw error;
  }

  const response = await dynamodb.send(
    new SearchVectorsCommand({
      TableName: requireEnv("TABLE_NAME"),
      IndexName: requireEnv("VECTOR_INDEX_NAME"),
      SearchVector: queryVector.map((component) => ({ N: String(component) })),
      TopK: SEARCH_CANDIDATE_POOL_SIZE,
      ...SEARCH_PROJECTION,
      // DynamoDB bills a search by these bytes. The completion log records them.
      ReturnConsumedCapacity: "TOTAL",
      // Undefined when the request has no filter: the command then carries no
      // SearchConditionExpression at all.
      ...buildSearchCondition(filters),
    }),
  );

  const threshold = Number(process.env.SIMILARITY_THRESHOLD ?? DEFAULT_SIMILARITY_THRESHOLD);
  const pool = (response.SearchResults ?? [])
    .flatMap((result): SearchResultShape[] => {
      if (!result.Item || typeof result.Score !== "number") return [];
      const item = unmarshall(result.Item) as StoredSearchItem;
      const imageUrl = imageUrlFor(item.imageKey);
      // COSINE Score is a distance: lower is better, 0 means identical.
      const distance = result.Score;
      const similarity = round(1 - distance);
      // Each field is named, so an attribute outside the contract never
      // reaches the response.
      return [
        {
          recipeId: item.recipeId,
          name: item.name,
          cuisine: item.cuisine,
          description: item.description,
          dietary: item.dietary,
          prepTimeMinutes: item.prepTimeMinutes,
          cookTimeMinutes: item.cookTimeMinutes,
          servings: item.servings,
          imageKey: item.imageKey,
          ...(imageUrl && { imageUrl }),
          ownerName: item.ownerName,
          ...summarizeRatings(item.ratingSum, item.ratingCount),
          similarity,
          distance,
        },
      ];
    })
    .filter((result) => result.similarity >= threshold)
    .sort((a, b) => b.similarity - a.similarity);

  const results = pool.slice(offset, offset + clampedTopK);
  const nextOffset = offset + clampedTopK;
  const hasMore = pool.length > nextOffset;

  logInfo("search complete", {
    query,
    filters,
    topK: clampedTopK,
    offset,
    poolSize: pool.length,
    resultCount: results.length,
    vectorSearchRequestBytes: response.ConsumedCapacity?.VectorSearchRequestBytes,
  });
  return success({
    query,
    ...filters,
    results,
    ...(hasMore && { nextCursor: encodeCursor({ offset: nextOffset, fingerprint }) }),
  });
};
