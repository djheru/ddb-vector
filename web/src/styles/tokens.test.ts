import { describe, expect, it } from "vitest";
import { COVER_TONES } from "../lib/covers";
import { contrastRatio, readColorTokens } from "../test/contrast";

/** WCAG 2.2: 4.5:1 for body text, 3:1 for large text and for the edge of a control. */
const TEXT_MIN = 4.5;
const LARGE_TEXT_MIN = 3;
const CONTROL_EDGE_MIN = 3;

const tokens = readColorTokens();

const token = (name: string): string => {
  const value = tokens[name];
  if (value === undefined) throw new Error(`index.css has no --color-${name}`);
  return value;
};

const ratio = (foreground: string, background: string): number =>
  contrastRatio(token(foreground), token(background));

describe("color tokens", () => {
  it.each([
    ["ink", "paper"],
    ["ink", "surface"],
    ["ink", "sunken"],
    ["ink-soft", "paper"],
    ["ink-soft", "surface"],
    ["ink-soft", "sunken"],
    ["ink-faint", "paper"],
    ["ink-faint", "surface"],
    ["ink-faint", "sunken"],
    ["leaf", "paper"],
    ["leaf", "surface"],
    ["chili", "paper"],
    ["chili", "surface"],
    ["chili", "chili-soft"],
    ["ink", "leaf-soft"],
    ["ink", "lamp"],
    ["ink", "lamp-soft"],
    ["rail-text", "rail"],
    ["rail-text", "rail-raised"],
    ["rail-muted", "rail"],
    ["rail-muted", "rail-raised"],
    ["lamp", "rail"],
    ["ink", "rail-text"],
  ])("%s on %s is readable as body text", (foreground, background) => {
    expect(ratio(foreground, background)).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it.each([
    ["lamp-deep", "paper"],
    ["lamp-deep", "sunken"],
  ])("%s on %s is readable as large text", (foreground, background) => {
    expect(ratio(foreground, background)).toBeGreaterThanOrEqual(LARGE_TEXT_MIN);
  });

  it.each([
    ["line-strong", "surface"],
    ["line-strong", "paper"],
    ["line-strong", "sunken"],
    ["rail-line-strong", "rail"],
    ["rail-line-strong", "rail-raised"],
  ])("the control edge %s shows on %s", (edge, background) => {
    expect(ratio(edge, background)).toBeGreaterThanOrEqual(CONTROL_EDGE_MIN);
  });
});

describe("cover tones", () => {
  it("has a color token for every tone", () => {
    for (const tone of COVER_TONES) expect(tokens).toHaveProperty(`cover-${tone}`);
  });

  it.each([...COVER_TONES])("the recipe name is readable on the %s cover", (tone) => {
    expect(ratio("rail-text", `cover-${tone}`)).toBeGreaterThanOrEqual(TEXT_MIN);
  });
});
