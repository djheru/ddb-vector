import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import {
  CUISINE_FILTER_MAX_ITEMS,
  CUISINE_FILTER_MIN_ITEMS,
  CUISINE_MAX_LENGTH,
  CUISINE_MIN_LENGTH,
  CUISINE_PATTERN,
  SERVINGS_MAX,
  SERVINGS_MIN,
  TIME_MINUTES_MAX,
  TIME_MINUTES_MIN,
} from "../shared/types";
import type { SearchFilters } from "../shared/types";

/**
 * Search filters: request validation and the SearchConditionExpression.
 *
 * Both functions are pure. Attribute names and operators come from the tables
 * in this file. Request values go only into ExpressionAttributeValues, never
 * into the expression string.
 */

export interface SearchCondition {
  SearchConditionExpression: string;
  ExpressionAttributeValues: Record<string, AttributeValue>;
}

// A request can use one cuisine field. `cuisine IN (...)` together with
// `NOT (cuisine IN (...))` has no clear meaning for a caller.
const CUISINE_FIELDS = ["cuisine", "cuisines", "excludeCuisines"] as const;
const CUISINE_FIELDS_PER_REQUEST_MAX = 1;
const CUISINE_LIST_FIELDS = ["cuisines", "excludeCuisines"] as const;
const CUISINE_FORMAT_MESSAGE = "must match the recipe cuisine format";

type CuisineListField = (typeof CUISINE_LIST_FIELDS)[number];

interface RangeFilterRule {
  field: "maxPrepTimeMinutes" | "maxCookTimeMinutes" | "minServings";
  attribute: string;
  operator: "<=" | ">=";
  min: number;
  max: number;
}

// One row per number filter. The row order is the validation order and the
// order of the conditions in the expression.
const RANGE_FILTERS = [
  {
    field: "maxPrepTimeMinutes",
    attribute: "prepTimeMinutes",
    operator: "<=",
    min: TIME_MINUTES_MIN,
    max: TIME_MINUTES_MAX,
  },
  {
    field: "maxCookTimeMinutes",
    attribute: "cookTimeMinutes",
    operator: "<=",
    min: TIME_MINUTES_MIN,
    max: TIME_MINUTES_MAX,
  },
  {
    field: "minServings",
    attribute: "servings",
    operator: ">=",
    min: SERVINGS_MIN,
    max: SERVINGS_MAX,
  },
] as const satisfies readonly RangeFilterRule[];

const isCuisine = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length >= CUISINE_MIN_LENGTH &&
  value.length <= CUISINE_MAX_LENGTH &&
  CUISINE_PATTERN.test(value);

const parseCuisineList = (field: CuisineListField, value: unknown): CoreResult<string[]> => {
  if (
    !Array.isArray(value) ||
    value.length < CUISINE_FILTER_MIN_ITEMS ||
    value.length > CUISINE_FILTER_MAX_ITEMS
  ) {
    return validationFailure(
      `${field} must be an array of ${CUISINE_FILTER_MIN_ITEMS}-${CUISINE_FILTER_MAX_ITEMS} cuisines`,
    );
  }
  const items: unknown[] = value;
  const cuisines: string[] = [];
  for (const [index, item] of items.entries()) {
    if (!isCuisine(item)) {
      return validationFailure(`${field}[${index}] ${CUISINE_FORMAT_MESSAGE}`);
    }
    cuisines.push(item);
  }
  // Duplicates removed and sorted: the same set of cuisines always gives the
  // same expression and the same cursor fingerprint.
  return success([...new Set(cuisines)].sort());
};

/**
 * Validates the optional filter fields of a search request. `undefined` means
 * "not supplied". Every other wrong type, `null` included, is a validation
 * failure that names the field. Values are rejected, not clamped.
 */
export const parseSearchFilters = (request: Record<string, unknown>): CoreResult<SearchFilters> => {
  const suppliedCuisineFields = CUISINE_FIELDS.filter((field) => request[field] !== undefined);
  if (suppliedCuisineFields.length > CUISINE_FIELDS_PER_REQUEST_MAX) {
    return validationFailure(`Use only one of ${CUISINE_FIELDS.join(", ")}`);
  }

  const filters: SearchFilters = {};

  const { cuisine } = request;
  if (cuisine !== undefined) {
    if (!isCuisine(cuisine)) return validationFailure(`cuisine ${CUISINE_FORMAT_MESSAGE}`);
    filters.cuisine = cuisine;
  }

  for (const field of CUISINE_LIST_FIELDS) {
    const value = request[field];
    if (value === undefined) continue;
    const result = parseCuisineList(field, value);
    if (!result.ok) return result;
    filters[field] = result.value;
  }

  for (const { field, min, max } of RANGE_FILTERS) {
    const value = request[field];
    // Presence check, not truthiness: 0 is a valid maximum time.
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      return validationFailure(`${field} must be an integer in range ${min}-${max}`);
    }
    filters[field] = value;
  }

  return success(filters);
};

const bindCuisines = (
  placeholderPrefix: string,
  cuisines: readonly string[],
): Record<string, AttributeValue> =>
  Object.fromEntries(
    cuisines.map((cuisine, index): [string, AttributeValue] => [
      `${placeholderPrefix}${index}`,
      { S: cuisine },
    ]),
  );

const placeholders = (values: Record<string, AttributeValue>): string =>
  Object.keys(values).join(", ");

/**
 * Builds the SearchVectors condition for filters that `parseSearchFilters`
 * returned. Returns `undefined` when there is no filter, so the caller sends
 * no SearchConditionExpression.
 */
export const buildSearchCondition = (filters: SearchFilters): SearchCondition | undefined => {
  const conditions: string[] = [];
  let values: Record<string, AttributeValue> = {};

  if (filters.cuisine !== undefined) {
    conditions.push("cuisine = :cuisine");
    values = { ...values, ":cuisine": { S: filters.cuisine } };
  }
  if (filters.cuisines !== undefined) {
    const bound = bindCuisines(":cuisine", filters.cuisines);
    conditions.push(`cuisine IN (${placeholders(bound)})`);
    values = { ...values, ...bound };
  }
  if (filters.excludeCuisines !== undefined) {
    // `cuisine` is required on every recipe, so NOT needs no attribute_exists guard.
    const bound = bindCuisines(":excluded", filters.excludeCuisines);
    conditions.push(`NOT (cuisine IN (${placeholders(bound)}))`);
    values = { ...values, ...bound };
  }
  for (const { field, attribute, operator } of RANGE_FILTERS) {
    const value = filters[field];
    if (value === undefined) continue;
    conditions.push(`${attribute} ${operator} :${field}`);
    values = { ...values, [`:${field}`]: { N: String(value) } };
  }

  if (conditions.length === 0) return undefined;
  return {
    SearchConditionExpression: conditions.join(" AND "),
    ExpressionAttributeValues: values,
  };
};
