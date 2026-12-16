import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicFile } from "../test/paths";
import {
  cuisineLabel,
  cuisinePhoto,
  genericPhoto,
  isValidCuisine,
  KNOWN_CUISINES,
  stableIndex,
} from "./cuisines";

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

describe("stock photos", () => {
  it("has a photo file for every known cuisine", () => {
    for (const cuisine of KNOWN_CUISINES) {
      const path = cuisinePhoto(cuisine, "seed");
      expect(path, cuisine).toMatch(/^\/images\/cuisine-[a-z-]+\.jpg$/);
      expect(existsSync(publicFile(path)), `${cuisine} -> ${path}`).toBe(true);
    }
  });

  it("ignores case and spaces around the cuisine", () => {
    expect(cuisinePhoto("  Italian ", "seed")).toBe("/images/cuisine-italian.jpg");
  });

  it("uses a generic photo for an unknown or missing cuisine", () => {
    expect(cuisinePhoto("nigerian", "recipe-1")).toMatch(/^\/images\/fallback-[1-3]\.jpg$/);
    expect(cuisinePhoto(undefined, "recipe-1")).toMatch(/^\/images\/fallback-[1-3]\.jpg$/);
  });

  it("picks the same generic photo for the same recipe every time", () => {
    expect(genericPhoto("recipe-42")).toBe(genericPhoto("recipe-42"));
  });

  it("has every generic photo on disk and uses more than one of them", () => {
    const picked = new Set(Array.from({ length: 60 }, (_, index) => genericPhoto(`recipe-${index}`)));
    expect(picked.size).toBe(3);
    for (const path of picked) expect(existsSync(publicFile(path)), path).toBe(true);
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
