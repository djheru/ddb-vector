import { describe, expect, it } from "vitest";
import { COVER_TONE_CLASS, COVER_TONES, coverInitial, coverTone } from "./covers";
import { KNOWN_CUISINES } from "./cuisines";

const MIN_DISTINCT_TONES = 5;

describe("coverTone", () => {
  it("gives a cuisine the same tone every time, whatever the recipe", () => {
    expect(coverTone("italian", "recipe-1")).toBe(coverTone("italian", "recipe-2"));
  });

  it("ignores case and spaces around the cuisine", () => {
    expect(coverTone("  Italian ", "seed")).toBe(coverTone("italian", "seed"));
  });

  it("gives every known cuisine a tone, and spreads them over the palette", () => {
    const tones = new Set(KNOWN_CUISINES.map((cuisine) => coverTone(cuisine, "seed")));
    for (const tone of tones) expect(COVER_TONES).toContain(tone);
    expect(tones.size).toBeGreaterThanOrEqual(MIN_DISTINCT_TONES);
  });

  it("picks a stable tone for a cuisine that is not in the list", () => {
    expect(COVER_TONES).toContain(coverTone("nigerian", "recipe-1"));
    expect(coverTone("nigerian", "recipe-1")).toBe(coverTone("nigerian", "recipe-9"));
  });

  it("picks the tone from the recipe when there is no cuisine", () => {
    expect(COVER_TONES).toContain(coverTone(undefined, "recipe-1"));
    expect(coverTone(undefined, "recipe-1")).toBe(coverTone(undefined, "recipe-1"));
  });

  it("has a background class for every tone", () => {
    for (const tone of COVER_TONES) expect(COVER_TONE_CLASS[tone]).toBe(`bg-cover-${tone}`);
  });
});

describe("coverInitial", () => {
  it.each([
    ["Spaghetti Carbonara", "S"],
    ["  butter chicken", "B"],
    ["“Quick” dal", "Q"],
    ["3-bean chili", "3"],
    ["Élan tart", "É"],
  ])("%s starts with %s", (name, initial) => {
    expect(coverInitial(name)).toBe(initial);
  });

  it("is empty for a name with no letter and no digit", () => {
    expect(coverInitial(" -- ")).toBe("");
  });
});
