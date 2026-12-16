import { describe, expect, it } from "vitest";
import { cuisineLabel, isValidCuisine, stableIndex } from "./cuisines";

describe("cuisineLabel", () => {
  it.each([
    ["italian", "Italian"],
    ["middle eastern", "Middle Eastern"],
    ["gluten-free", "Gluten-Free"],
  ])("%s is shown as %s", (stored, label) => {
    expect(cuisineLabel(stored)).toBe(label);
  });
});

describe("isValidCuisine", () => {
  it("accepts letters, spaces, and hyphens", () => {
    expect(isValidCuisine("thai")).toBe(true);
    expect(isValidCuisine("middle eastern")).toBe(true);
    expect(isValidCuisine("tex-mex")).toBe(true);
  });

  it("rejects what the API pattern rejects", () => {
    expect(isValidCuisine("x")).toBe(false);
    expect(isValidCuisine("c0de")).toBe(false);
    expect(isValidCuisine("-thai")).toBe(false);
    expect(isValidCuisine("a".repeat(101))).toBe(false);
  });
});

describe("stableIndex", () => {
  it("stays inside the range", () => {
    for (let index = 0; index < 200; index += 1) {
      const value = stableIndex(`seed-${index}`, 6);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(6);
    }
  });
});
