/**
 * Search filter probes for scripts/smoke.ts.
 *
 * This module is pure: data and functions, no network and no environment. A
 * unit test (test/scripts/smoke-filter-probes.test.ts) runs the probes against
 * simulated engines that ignore or over-apply a filter, and proves that the
 * probes fail for each one. The smoke script is the only live proof that
 * DynamoDB applies the filters, so a probe that cannot fail is a defect.
 */
import type { SearchFilters } from "../functions/shared/types";

// The smoke recipe sits on the boundary of every range filter: the probes
// search at exactly these values and one step past them.
export const SMOKE_CUISINE = "mexican";
export const SMOKE_PREP_TIME_MINUTES = 15;
export const SMOKE_COOK_TIME_MINUTES = 45;
export const SMOKE_SERVINGS = 4;
export const OTHER_CUISINE = "thai";

/** Shares no keyword with the smoke recipe text. */
export const PARAPHRASE_QUERY = "hot and hearty poultry dish";
/** The largest page (topK maximum), so paging does not cut off a matching recipe. */
export const FILTER_CHECK_PAGE_SIZE = 25;

/** Smallest integer step across a filter boundary. */
const STEP = 1;

export interface SmokeSearchResult {
  recipeId: string;
  cuisine?: string;
  prepTimeMinutes?: number;
  cookTimeMinutes?: number;
  servings?: number;
  similarity: number;
}

export interface FilterProbe {
  /** Starts every check label of this probe. */
  name: string;
  filters: SearchFilters;
  /** `true`: the smoke recipe must be in the results. `false`: it must not be. */
  keepsSmokeRecipe: boolean;
}

export interface ProbeCheck {
  label: string;
  ok: boolean;
}

const exactValueFilters: SearchFilters = {
  cuisines: [SMOKE_CUISINE, OTHER_CUISINE],
  maxPrepTimeMinutes: SMOKE_PREP_TIME_MINUTES,
  maxCookTimeMinutes: SMOKE_COOK_TIME_MINUTES,
  minServings: SMOKE_SERVINGS,
};

export const FILTER_PROBES: readonly FilterProbe[] = [
  {
    name: "all filters at the recipe's exact values",
    filters: exactValueFilters,
    keepsSmokeRecipe: true,
  },
  {
    name: "all filters with a max prep time below the recipe's",
    filters: { ...exactValueFilters, maxPrepTimeMinutes: SMOKE_PREP_TIME_MINUTES - STEP },
    keepsSmokeRecipe: false,
  },
  {
    name: "a max cook time below the recipe's",
    filters: { maxCookTimeMinutes: SMOKE_COOK_TIME_MINUTES - STEP },
    keepsSmokeRecipe: false,
  },
  {
    name: "a min servings above the recipe's",
    filters: { minServings: SMOKE_SERVINGS + STEP },
    keepsSmokeRecipe: false,
  },
  {
    name: "cuisines without the recipe's cuisine",
    filters: { cuisines: [OTHER_CUISINE] },
    keepsSmokeRecipe: false,
  },
  {
    name: "excludeCuisines with the recipe's cuisine",
    filters: { excludeCuisines: [SMOKE_CUISINE] },
    keepsSmokeRecipe: false,
  },
  // Guards against an exclusion that matches nothing: `NOT (cuisine IN (...))`
  // is the one expression this project had never sent before.
  {
    name: "excludeCuisines with another cuisine",
    filters: { excludeCuisines: [OTHER_CUISINE] },
    keepsSmokeRecipe: true,
  },
];

/**
 * The search with no filter that must find the smoke recipe. It asks for the
 * largest page. A stage with a full catalog holds recipes that are closer to
 * the paraphrase than the smoke recipe is, and the default page (5 results)
 * does not reach it. Dev on 2026-12-19: 470 recipes, the smoke recipe in
 * place 10.
 */
export const paraphraseSearchRequest = (): Record<string, unknown> => ({
  query: PARAPHRASE_QUERY,
  topK: FILTER_CHECK_PAGE_SIZE,
});

/** The REST body and the GraphQL variables use the same field names. */
export const probeSearchRequest = (probe: FilterProbe): Record<string, unknown> => ({
  ...paraphraseSearchRequest(),
  ...probe.filters,
});

// A result with a missing attribute fails a filter on that attribute: `=`,
// `IN`, and the range operators never match an item that lacks the attribute.
const satisfiesFilters = (result: SmokeSearchResult, filters: SearchFilters): boolean => {
  const { cuisine, prepTimeMinutes, cookTimeMinutes, servings } = result;
  if (filters.cuisine !== undefined && cuisine !== filters.cuisine) return false;
  if (
    filters.cuisines !== undefined &&
    (cuisine === undefined || !filters.cuisines.includes(cuisine))
  ) {
    return false;
  }
  if (cuisine !== undefined && filters.excludeCuisines?.includes(cuisine)) return false;
  if (
    filters.maxPrepTimeMinutes !== undefined &&
    (prepTimeMinutes === undefined || prepTimeMinutes > filters.maxPrepTimeMinutes)
  ) {
    return false;
  }
  if (
    filters.maxCookTimeMinutes !== undefined &&
    (cookTimeMinutes === undefined || cookTimeMinutes > filters.maxCookTimeMinutes)
  ) {
    return false;
  }
  if (
    filters.minServings !== undefined &&
    (servings === undefined || servings < filters.minServings)
  ) {
    return false;
  }
  return true;
};

/**
 * Two checks per probe: the smoke recipe is present or absent as expected, and
 * every returned result satisfies the probe's filters.
 */
export const evaluateProbe = (
  probe: FilterProbe,
  results: readonly SmokeSearchResult[],
  smokeRecipeId: string,
): ProbeCheck[] => {
  const found = results.some((result) => result.recipeId === smokeRecipeId);
  return [
    {
      label: `${probe.name}: ${probe.keepsSmokeRecipe ? "keeps" : "removes"} the smoke recipe`,
      ok: found === probe.keepsSmokeRecipe,
    },
    {
      label: `${probe.name}: every result satisfies the filters`,
      ok: results.every((result) => satisfiesFilters(result, probe.filters)),
    },
  ];
};
