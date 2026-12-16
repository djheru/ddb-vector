import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import type { ListRecipesParams } from "./core";

/**
 * The list parameters of a REST request. A query string holds only text, so
 * this module turns the text into the types that the core validates.
 */

const CUISINE_SEPARATOR = ",";
const CUISINE_MODES = ["include", "exclude"] as const;
/** A plain decimal integer: no sign, no exponent, no empty text. */
const INTEGER_PATTERN = /^(0|[1-9]\d*)$/;

type CuisineMode = (typeof CUISINE_MODES)[number];

const isCuisineMode = (value: string): value is CuisineMode =>
  (CUISINE_MODES as readonly string[]).includes(value);

/** Text that is not a plain integer becomes NaN. The core rejects it and names the field. */
const toInteger = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  return INTEGER_PATTERN.test(value) ? Number(value) : Number.NaN;
};

export const parseListQuery = (
  query: Record<string, string | undefined>,
): CoreResult<ListRecipesParams> => {
  const mode = query.cuisineMode ?? "include";
  if (!isCuisineMode(mode)) {
    return validationFailure(`cuisineMode must be one of ${CUISINE_MODES.join(", ")}`);
  }
  // `cuisineMode` with no `cuisines` selects nothing, so it changes nothing.
  const cuisines = query.cuisines?.split(CUISINE_SEPARATOR);

  return success({
    pageSize: query.pageSize,
    cursor: query.cursor,
    ...(cuisines && (mode === "include" ? { cuisines } : { excludeCuisines: cuisines })),
    maxPrepTimeMinutes: toInteger(query.maxPrepTimeMinutes),
    maxCookTimeMinutes: toInteger(query.maxCookTimeMinutes),
    minServings: toInteger(query.minServings),
  });
};
