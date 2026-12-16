import type { ListFilters, SearchInput } from "../api/types";
import { isValidCuisine } from "./cuisines";

/**
 * The search form state. It lives in the URL so a search can be shared and
 * the browser back button works.
 *
 *   /recipes?q=smoky+chicken&cuisines=mexican,thai&maxCook=30&minServings=4&topK=15
 *   /recipes?q=noodles&not=italian
 */
export type CuisineMode = "any" | "include" | "exclude";

export interface SearchState {
  readonly q: string;
  readonly cuisineMode: CuisineMode;
  /** Lower case, unique, sorted. Empty when cuisineMode is "any". */
  readonly cuisines: readonly string[];
  readonly maxPrep?: number;
  readonly maxCook?: number;
  readonly minServings?: number;
  /** Results per page. */
  readonly topK: number;
}

// Bounds mirror openapi/openapi.yaml.
export const QUERY_MAX_LENGTH = 1000;
export const CUISINE_FILTER_MAX_ITEMS = 10;
export const TIME_MINUTES_MAX = 10080;
export const SERVINGS_MIN = 1;
export const SERVINGS_MAX = 1000;
export const TOP_K_MIN = 1;
export const TOP_K_MAX = 25;
/** The API default is 5. A results page reads better with more. */
export const TOP_K_DEFAULT = 10;
export const TOP_K_CHOICES = [5, 10, 15, 25] as const;

export const EMPTY_SEARCH: SearchState = {
  q: "",
  cuisineMode: "any",
  cuisines: [],
  topK: TOP_K_DEFAULT,
};

const PARAM = {
  q: "q",
  include: "cuisines",
  exclude: "not",
  maxPrep: "maxPrep",
  maxCook: "maxCook",
  minServings: "minServings",
  topK: "topK",
} as const;

const parseInteger = (raw: string | null, min: number, max: number): number | undefined => {
  if (raw === null || !/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return value >= min && value <= max ? value : undefined;
};

export const normalizeCuisines = (values: readonly string[]): string[] =>
  [...new Set(values.map((value) => value.trim().toLowerCase()).filter(isValidCuisine))]
    .sort()
    .slice(0, CUISINE_FILTER_MAX_ITEMS);

const parseCuisineList = (raw: string | null): string[] =>
  raw === null ? [] : normalizeCuisines(raw.split(","));

/** Reads the state from a query string. Values outside the contract are dropped. */
export const parseSearchState = (params: URLSearchParams): SearchState => {
  const included = parseCuisineList(params.get(PARAM.include));
  const excluded = parseCuisineList(params.get(PARAM.exclude));
  // The API accepts only one cuisine filter. "Only these" wins over "not these".
  const cuisineMode: CuisineMode =
    included.length > 0 ? "include" : excluded.length > 0 ? "exclude" : "any";

  const maxPrep = parseInteger(params.get(PARAM.maxPrep), 0, TIME_MINUTES_MAX);
  const maxCook = parseInteger(params.get(PARAM.maxCook), 0, TIME_MINUTES_MAX);
  const minServings = parseInteger(params.get(PARAM.minServings), SERVINGS_MIN, SERVINGS_MAX);

  return {
    q: (params.get(PARAM.q) ?? "").trim().slice(0, QUERY_MAX_LENGTH),
    cuisineMode,
    cuisines: cuisineMode === "include" ? included : cuisineMode === "exclude" ? excluded : [],
    ...(maxPrep !== undefined && { maxPrep }),
    ...(maxCook !== undefined && { maxCook }),
    ...(minServings !== undefined && { minServings }),
    topK: parseInteger(params.get(PARAM.topK), TOP_K_MIN, TOP_K_MAX) ?? TOP_K_DEFAULT,
  };
};

/** Writes the state as a query string. Defaults are left out to keep links short. */
export const toSearchParams = (state: SearchState): URLSearchParams => {
  const params = new URLSearchParams();
  const q = state.q.trim();
  if (q !== "") params.set(PARAM.q, q);
  if (state.cuisineMode !== "any" && state.cuisines.length > 0) {
    params.set(
      state.cuisineMode === "include" ? PARAM.include : PARAM.exclude,
      normalizeCuisines(state.cuisines).join(","),
    );
  }
  if (state.maxPrep !== undefined) params.set(PARAM.maxPrep, String(state.maxPrep));
  if (state.maxCook !== undefined) params.set(PARAM.maxCook, String(state.maxCook));
  if (state.minServings !== undefined) params.set(PARAM.minServings, String(state.minServings));
  if (state.topK !== TOP_K_DEFAULT) params.set(PARAM.topK, String(state.topK));
  return params;
};

/** Path and query for a link that opens this search. */
export const searchHref = (state: Partial<SearchState> & { q: string }): string => {
  const text = toSearchParams({ ...EMPTY_SEARCH, ...state }).toString();
  return text === "" ? "/recipes" : `/recipes?${text}`;
};

/**
 * A search needs words. Filters alone cannot run one: with no words, the
 * filters narrow the A to Z list (`toListFilters`).
 */
export const isSearchable = (state: SearchState): boolean => state.q.trim() !== "";

export const activeFilterCount = (state: SearchState): number =>
  (state.cuisineMode !== "any" && state.cuisines.length > 0 ? 1 : 0) +
  (state.maxPrep !== undefined ? 1 : 0) +
  (state.maxCook !== undefined ? 1 : 0) +
  (state.minServings !== undefined ? 1 : 0);

/**
 * Builds the request body. One selected cuisine uses `cuisine`, several use
 * `cuisines`, and the exclude mode uses `excludeCuisines`: the API accepts at
 * most one of the three.
 */
export const toSearchRequest = (state: SearchState, cursor?: string): SearchInput => {
  const cuisines = normalizeCuisines(state.cuisines);
  const [onlyCuisine] = cuisines;
  return {
    query: state.q.trim(),
    topK: state.topK,
    ...(state.cuisineMode === "include" &&
      cuisines.length === 1 &&
      onlyCuisine !== undefined && { cuisine: onlyCuisine }),
    ...(state.cuisineMode === "include" && cuisines.length > 1 && { cuisines }),
    ...(state.cuisineMode === "exclude" && cuisines.length > 0 && { excludeCuisines: cuisines }),
    ...(state.maxPrep !== undefined && { maxPrepTimeMinutes: state.maxPrep }),
    ...(state.maxCook !== undefined && { maxCookTimeMinutes: state.maxCook }),
    ...(state.minServings !== undefined && { minServings: state.minServings }),
    ...(cursor !== undefined && { cursor }),
  };
};

/**
 * The same filters for the A to Z list (`GET /recipes`). The list takes one
 * `cuisines` value and a mode, where the search takes one of three fields.
 */
export const toListFilters = (state: SearchState): ListFilters => {
  const cuisines = state.cuisineMode === "any" ? [] : normalizeCuisines(state.cuisines);
  return {
    ...(cuisines.length > 0 && { cuisines }),
    ...(cuisines.length > 0 && state.cuisineMode === "exclude" && { cuisineMode: "exclude" as const }),
    ...(state.maxPrep !== undefined && { maxPrepTimeMinutes: state.maxPrep }),
    ...(state.maxCook !== undefined && { maxCookTimeMinutes: state.maxCook }),
    ...(state.minServings !== undefined && { minServings: state.minServings }),
  };
};
