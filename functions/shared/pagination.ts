import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { validationFailure } from "./results";
import type { CoreResult } from "./results";
import {
  CURSOR_MAX_LENGTH,
  isRecord,
  LIST_PAGE_SIZE_DEFAULT,
  LIST_PAGE_SIZE_MAX,
  LIST_PAGE_SIZE_MIN,
} from "./types";
import type { SearchFilters } from "./types";

/**
 * Cursors are opaque base64url-encoded JSON. They carry no secrets (list
 * cursors hold the DynamoDB LastEvaluatedKey; search cursors hold an offset
 * plus a fingerprint of the query they belong to) and are validated
 * structurally on the way back in.
 */
export const encodeCursor = (payload: unknown): string =>
  Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");

/** Returns undefined for anything that is not valid base64url-encoded JSON. */
export const decodeCursor = (cursor: string): unknown => {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
};

const FINGERPRINT_LENGTH = 16;

/**
 * Binds a search cursor to the query and filters it was issued for, so a
 * cursor from one search cannot silently page through a different one.
 *
 * The canonical form is a JSON array with one fixed position per field, so key
 * order cannot change the hash and an absent filter (`null`) differs from a
 * zero or an empty value. Callers pass lists already normalized by
 * `parseSearchFilters`.
 */
export const searchFingerprint = (query: string, filters: SearchFilters): string =>
  createHash("sha256")
    .update(
      JSON.stringify([
        query,
        filters.cuisine ?? null,
        filters.cuisines ?? null,
        filters.excludeCuisines ?? null,
        filters.maxPrepTimeMinutes ?? null,
        filters.maxCookTimeMinutes ?? null,
        filters.minServings ?? null,
      ]),
    )
    .digest("hex")
    .slice(0, FINGERPRINT_LENGTH);

export interface SearchCursor {
  offset: number;
  fingerprint: string;
}

export const isSearchCursor = (value: unknown): value is SearchCursor =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as Record<string, unknown>).offset === "number" &&
  Number.isInteger((value as Record<string, unknown>).offset) &&
  ((value as Record<string, unknown>).offset as number) >= 0 &&
  typeof (value as Record<string, unknown>).fingerprint === "string";

/**
 * REST delivers pageSize as a query-string string, GraphQL as an Int; both are
 * coerced here. The gateway does not schema-validate query parameter ranges,
 * so the declared 1-50 bound is enforced with a 400, not a clamp.
 */
export const parsePageSize = (value: unknown): CoreResult<number> => {
  if (value === undefined) return { ok: true, value: LIST_PAGE_SIZE_DEFAULT };
  const parsed = typeof value === "string" ? Number(value) : value;
  if (
    typeof parsed !== "number" ||
    !Number.isInteger(parsed) ||
    parsed < LIST_PAGE_SIZE_MIN ||
    parsed > LIST_PAGE_SIZE_MAX
  ) {
    return validationFailure(
      `pageSize must be an integer in range ${LIST_PAGE_SIZE_MIN}-${LIST_PAGE_SIZE_MAX}`,
    );
  }
  return { ok: true, value: parsed };
};

// A marshalled string attribute is { S: "..." } and nothing else.
const STRING_ATTRIBUTE_KEY_COUNT = 1;

/**
 * A list cursor is a marshalled DynamoDB LastEvaluatedKey. This accepts only a
 * cursor with exactly the given attributes, all strings. Anything else returns
 * undefined, so a bad cursor never reaches DynamoDB.
 */
export const decodeStartKey = (
  cursor: unknown,
  fields: readonly string[],
): Record<string, AttributeValue> | undefined => {
  if (typeof cursor !== "string" || cursor.length > CURSOR_MAX_LENGTH) return undefined;
  const decoded = decodeCursor(cursor);
  if (!isRecord(decoded) || Object.keys(decoded).length !== fields.length) return undefined;
  const valid = fields.every((field) => {
    const attribute = decoded[field];
    // Exactly one data type: DynamoDB rejects { S, N } with a ValidationException.
    return (
      isRecord(attribute) &&
      Object.keys(attribute).length === STRING_ATTRIBUTE_KEY_COUNT &&
      typeof attribute.S === "string"
    );
  });
  return valid ? (decoded as Record<string, AttributeValue>) : undefined;
};
