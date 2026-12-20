import { describe, expect, it } from "vitest";
import { TOP_K_DEFAULT, TOP_K_MAX } from "../../functions/shared/types";
import type { SearchFilters } from "../../functions/shared/types";
import {
  evaluateProbe,
  FILTER_CHECK_PAGE_SIZE,
  FILTER_PROBES,
  PARAPHRASE_QUERY,
  paraphraseSearchRequest,
  probeSearchRequest,
  SMOKE_COOK_TIME_MINUTES,
  SMOKE_CUISINE,
  SMOKE_PREP_TIME_MINUTES,
  SMOKE_SERVINGS,
} from "../../scripts/smoke-filter-probes";
import type { SmokeSearchResult } from "../../scripts/smoke-filter-probes";

const SMOKE_RECIPE_ID = "550e8400-e29b-41d4-a716-446655440000";

const smokeRecipe: SmokeSearchResult = {
  recipeId: SMOKE_RECIPE_ID,
  cuisine: SMOKE_CUISINE,
  prepTimeMinutes: SMOKE_PREP_TIME_MINUTES,
  cookTimeMinutes: SMOKE_COOK_TIME_MINUTES,
  servings: SMOKE_SERVINGS,
  similarity: 0.5,
};

// The worst case for the probes: a table that holds only the smoke recipe (a
// new sandbox). No other recipe can reveal a broken filter.
const table: SmokeSearchResult[] = [smokeRecipe];

type Engine = (filters: SearchFilters) => SmokeSearchResult[];

/** Reference filter semantics, written here independently of the script. */
const matches = (recipe: SmokeSearchResult, filters: SearchFilters): boolean => {
  const cuisine = recipe.cuisine ?? "";
  const prep = recipe.prepTimeMinutes ?? Number.POSITIVE_INFINITY;
  const cook = recipe.cookTimeMinutes ?? Number.POSITIVE_INFINITY;
  const servings = recipe.servings ?? Number.NEGATIVE_INFINITY;
  if (filters.cuisine !== undefined && cuisine !== filters.cuisine) return false;
  if (filters.cuisines !== undefined && !filters.cuisines.includes(cuisine)) return false;
  if (filters.excludeCuisines?.includes(cuisine)) return false;
  if (filters.maxPrepTimeMinutes !== undefined && prep > filters.maxPrepTimeMinutes) return false;
  if (filters.maxCookTimeMinutes !== undefined && cook > filters.maxCookTimeMinutes) return false;
  if (filters.minServings !== undefined && servings < filters.minServings) return false;
  return true;
};

const correctEngine: Engine = (filters) => table.filter((recipe) => matches(recipe, filters));

/** An engine that accepts the filter but does not apply it. */
const ignoring =
  (field: keyof SearchFilters): Engine =>
  (filters) => {
    const applied: SearchFilters = { ...filters };
    delete applied[field];
    return correctEngine(applied);
  };

/** An engine that returns no result at all when the filter is present. */
const matchingNothingFor =
  (field: keyof SearchFilters): Engine =>
  (filters) =>
    filters[field] === undefined ? correctEngine(filters) : [];

/** An engine that uses `<` and `>` where the contract says `<=` and `>=`. */
const strictRanges: Engine = (filters) =>
  correctEngine({
    ...filters,
    ...(filters.maxPrepTimeMinutes !== undefined && {
      maxPrepTimeMinutes: filters.maxPrepTimeMinutes - 1,
    }),
    ...(filters.maxCookTimeMinutes !== undefined && {
      maxCookTimeMinutes: filters.maxCookTimeMinutes - 1,
    }),
    ...(filters.minServings !== undefined && { minServings: filters.minServings + 1 }),
  });

const intruder: SmokeSearchResult = {
  recipeId: "650e8400-e29b-41d4-a716-446655440999",
  cuisine: "greek",
  prepTimeMinutes: 600,
  cookTimeMinutes: 600,
  servings: 1,
  similarity: 0.4,
};

/** An engine that also returns a recipe that no probe's filters allow. */
const leakingARecipe: Engine = (filters) => [...correctEngine(filters), intruder];

const brokenEngines: [string, Engine][] = [
  ["ignores maxPrepTimeMinutes", ignoring("maxPrepTimeMinutes")],
  ["ignores maxCookTimeMinutes", ignoring("maxCookTimeMinutes")],
  ["ignores minServings", ignoring("minServings")],
  ["ignores cuisines", ignoring("cuisines")],
  ["ignores excludeCuisines", ignoring("excludeCuisines")],
  ["matches nothing for excludeCuisines", matchingNothingFor("excludeCuisines")],
  ["matches nothing for cuisines", matchingNothingFor("cuisines")],
  ["uses strict range operators", strictRanges],
  ["returns nothing", () => []],
  ["leaks a recipe that violates the filters", leakingARecipe],
];

const failedChecks = (engine: Engine): string[] =>
  FILTER_PROBES.flatMap((probe) =>
    evaluateProbe(probe, engine(probe.filters), SMOKE_RECIPE_ID)
      .filter((check) => !check.ok)
      .map((check) => check.label),
  );

describe("smoke filter probes", () => {
  it("pass against an engine that applies every filter", () => {
    expect(failedChecks(correctEngine)).toEqual([]);
  });

  it.each(brokenEngines)("fail against an engine that %s", (_name, engine) => {
    expect(failedChecks(engine)).not.toEqual([]);
  });

  it("give every check a distinct label", () => {
    const labels = FILTER_PROBES.flatMap((probe) =>
      evaluateProbe(probe, [], SMOKE_RECIPE_ID).map((check) => check.label),
    );
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("build a search request with the paraphrase query and the largest page", () => {
    const probe = FILTER_PROBES[0]!;
    expect(probeSearchRequest(probe)).toEqual({
      query: PARAPHRASE_QUERY,
      topK: FILTER_CHECK_PAGE_SIZE,
      ...probe.filters,
    });
  });
});

// Dev on 2026-12-19, with the full catalog (470 recipes): 9 recipes were
// closer to the paraphrase than the smoke recipe, so it was in place 10.
const CLOSER_RECIPES_IN_A_FULL_STAGE = 9;
const SIMILARITY_STEP = 0.01;

/**
 * One page of a search in a stage where `closerRecipes` recipes are closer to
 * the query than the smoke recipe. The page size follows the API: the default
 * when the request names none, and never more than the maximum.
 */
const searchPage = (
  request: Record<string, unknown>,
  closerRecipes: number,
): SmokeSearchResult[] => {
  const pageSize =
    typeof request.topK === "number" ? Math.min(request.topK, TOP_K_MAX) : TOP_K_DEFAULT;
  const closer = Array.from(
    { length: closerRecipes },
    (_, index): SmokeSearchResult => ({
      recipeId: `closer-${index}`,
      similarity: smokeRecipe.similarity + (index + 1) * SIMILARITY_STEP,
    }),
  );
  return [...closer, smokeRecipe]
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, pageSize);
};

describe("the paraphrase search of the smoke script", () => {
  it("finds the smoke recipe in a stage where other recipes are closer to the paraphrase", () => {
    const page = searchPage(paraphraseSearchRequest(), CLOSER_RECIPES_IN_A_FULL_STAGE);
    expect(page.map((result) => result.recipeId)).toContain(SMOKE_RECIPE_ID);
  });

  it("sends the paraphrase query and the largest page, with no filter", () => {
    expect(paraphraseSearchRequest()).toEqual({
      query: PARAPHRASE_QUERY,
      topK: FILTER_CHECK_PAGE_SIZE,
    });
  });
});
