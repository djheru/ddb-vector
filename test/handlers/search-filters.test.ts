import { describe, expect, it } from "vitest";
import { buildSearchCondition, parseSearchFilters } from "../../functions/search-recipes/filters";
import type { SearchFilters } from "../../functions/shared/types";

const CUISINE_FORMAT = "must match the recipe cuisine format";
const TIME_RANGE = "must be an integer in range 0-10080";
const SERVINGS_RANGE = "must be an integer in range 1-1000";

const parsed = (request: Record<string, unknown>): SearchFilters => {
  const result = parseSearchFilters(request);
  if (!result.ok) throw new Error(`expected success, got: ${result.message}`);
  return result.value;
};

const failureMessage = (request: Record<string, unknown>): string => {
  const result = parseSearchFilters(request);
  if (result.ok) throw new Error("expected a validation failure");
  expect(result.kind).toBe("validation");
  return result.message;
};

describe("parseSearchFilters", () => {
  it("returns an empty object when no filter is supplied", () => {
    expect(parsed({ query: "stew", topK: 3 })).toEqual({});
  });

  it("returns only the supplied filters", () => {
    expect(parsed({ cuisine: "mexican" })).toEqual({ cuisine: "mexican" });
    expect(
      parsed({ cuisines: ["thai"], maxPrepTimeMinutes: 15, maxCookTimeMinutes: 20, minServings: 4 }),
    ).toEqual({ cuisines: ["thai"], maxPrepTimeMinutes: 15, maxCookTimeMinutes: 20, minServings: 4 });
  });

  it("removes duplicates from lists and sorts them", () => {
    expect(parsed({ cuisines: ["thai", "mexican", "thai"] })).toEqual({ cuisines: ["mexican", "thai"] });
    expect(parsed({ excludeCuisines: ["thai", "greek"] })).toEqual({ excludeCuisines: ["greek", "thai"] });
  });

  it("accepts the boundary values, including zero", () => {
    const bounds = { maxPrepTimeMinutes: 0, maxCookTimeMinutes: 10080, minServings: 1 };
    expect(parsed(bounds)).toEqual(bounds);
    expect(parsed({ minServings: 1000 })).toEqual({ minServings: 1000 });
  });

  it("rejects more than one cuisine field", () => {
    for (const request of [
      { cuisine: "thai", cuisines: ["thai"] },
      { cuisine: "thai", excludeCuisines: ["greek"] },
      { cuisines: ["thai"], excludeCuisines: ["greek"] },
    ]) {
      expect(failureMessage(request)).toBe("Use only one of cuisine, cuisines, excludeCuisines");
    }
  });

  it("rejects empty, oversized, and non-array lists and names the field", () => {
    const tooMany = Array.from({ length: 11 }, () => "thai");
    for (const field of ["cuisines", "excludeCuisines"]) {
      for (const value of [[], tooMany, "thai", null]) {
        expect(failureMessage({ [field]: value })).toBe(`${field} must be an array of 1-10 cuisines`);
      }
    }
  });

  it("rejects a list entry that is not a valid cuisine and names its index", () => {
    expect(failureMessage({ cuisines: ["thai", "x"] })).toBe(`cuisines[1] ${CUISINE_FORMAT}`);
    expect(failureMessage({ excludeCuisines: [7] })).toBe(`excludeCuisines[0] ${CUISINE_FORMAT}`);
    expect(failureMessage({ cuisines: ["thai) OR (cuisine = :x"] })).toBe(`cuisines[0] ${CUISINE_FORMAT}`);
  });

  it("rejects numbers that are fractional, strings, null, or out of range", () => {
    const cases: [string, unknown, string][] = [
      ["maxPrepTimeMinutes", 15.5, TIME_RANGE],
      ["maxPrepTimeMinutes", "15", TIME_RANGE],
      ["maxPrepTimeMinutes", -1, TIME_RANGE],
      ["maxCookTimeMinutes", 10081, TIME_RANGE],
      ["maxCookTimeMinutes", null, TIME_RANGE],
      ["minServings", 0, SERVINGS_RANGE],
      ["minServings", 1001, SERVINGS_RANGE],
    ];
    for (const [field, value, range] of cases) {
      expect(failureMessage({ [field]: value })).toBe(`${field} ${range}`);
    }
  });

  it("keeps the existing rule for the single cuisine field", () => {
    expect(failureMessage({ cuisine: "x" })).toBe(`cuisine ${CUISINE_FORMAT}`);
    expect(failureMessage({ cuisine: 5 })).toBe(`cuisine ${CUISINE_FORMAT}`);
  });
});

describe("buildSearchCondition", () => {
  it("returns undefined when there is no filter", () => {
    expect(buildSearchCondition({})).toBeUndefined();
  });

  it("keeps the equality form for the single cuisine filter", () => {
    expect(buildSearchCondition({ cuisine: "mexican" })).toEqual({
      SearchConditionExpression: "cuisine = :cuisine",
      ExpressionAttributeValues: { ":cuisine": { S: "mexican" } },
    });
  });

  it("builds IN for cuisines and NOT IN for excludeCuisines", () => {
    expect(buildSearchCondition({ cuisines: ["mexican", "thai"] })).toEqual({
      SearchConditionExpression: "cuisine IN (:cuisine0, :cuisine1)",
      ExpressionAttributeValues: { ":cuisine0": { S: "mexican" }, ":cuisine1": { S: "thai" } },
    });
    expect(buildSearchCondition({ excludeCuisines: ["greek"] })).toEqual({
      SearchConditionExpression: "NOT (cuisine IN (:excluded0))",
      ExpressionAttributeValues: { ":excluded0": { S: "greek" } },
    });
  });

  it("builds a range condition for each number filter, including zero", () => {
    expect(buildSearchCondition({ maxPrepTimeMinutes: 0 })).toEqual({
      SearchConditionExpression: "prepTimeMinutes <= :maxPrepTimeMinutes",
      ExpressionAttributeValues: { ":maxPrepTimeMinutes": { N: "0" } },
    });
    expect(buildSearchCondition({ maxCookTimeMinutes: 20 })).toEqual({
      SearchConditionExpression: "cookTimeMinutes <= :maxCookTimeMinutes",
      ExpressionAttributeValues: { ":maxCookTimeMinutes": { N: "20" } },
    });
    expect(buildSearchCondition({ minServings: 4 })).toEqual({
      SearchConditionExpression: "servings >= :minServings",
      ExpressionAttributeValues: { ":minServings": { N: "4" } },
    });
  });

  it("joins all conditions with AND in a fixed order", () => {
    expect(
      buildSearchCondition({
        minServings: 4,
        maxCookTimeMinutes: 20,
        maxPrepTimeMinutes: 15,
        cuisines: ["thai", "vietnamese"],
      }),
    ).toEqual({
      SearchConditionExpression:
        "cuisine IN (:cuisine0, :cuisine1) AND prepTimeMinutes <= :maxPrepTimeMinutes AND cookTimeMinutes <= :maxCookTimeMinutes AND servings >= :minServings",
      ExpressionAttributeValues: {
        ":cuisine0": { S: "thai" },
        ":cuisine1": { S: "vietnamese" },
        ":maxPrepTimeMinutes": { N: "15" },
        ":maxCookTimeMinutes": { N: "20" },
        ":minServings": { N: "4" },
      },
    });
  });
});
