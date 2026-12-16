import { describe, expect, it } from "vitest";
import { matchBand, matchBandLabel, relativeMatch } from "./match";

describe("relativeMatch", () => {
  it("is 1 for the best result of the search", () => {
    expect(relativeMatch(0.31, 0.31)).toBe(1);
  });

  it("is the share of the best result's similarity", () => {
    expect(relativeMatch(0.2, 0.4)).toBeCloseTo(0.5);
  });

  it("never exceeds 1", () => {
    expect(relativeMatch(0.5, 0.4)).toBe(1);
  });

  it("keeps a small visible value for a weak or negative similarity", () => {
    expect(relativeMatch(0.001, 0.4)).toBeGreaterThan(0);
    expect(relativeMatch(-0.2, 0.4)).toBeGreaterThan(0);
    expect(relativeMatch(0.2, 0)).toBeGreaterThan(0);
  });
});

describe("matchBand", () => {
  it.each([
    [1, "closest"],
    [0.9, "closest"],
    [0.89, "strong"],
    [0.72, "strong"],
    [0.71, "related"],
    [0.08, "related"],
  ] as const)("%f is %s", (relative, band) => {
    expect(matchBand(relative)).toBe(band);
  });

  it("names a typical good Titan score as a strong match, not as a low percentage", () => {
    // 0.3 looks poor as a raw percentage. Relative to a best score of 0.38 it is strong.
    expect(matchBandLabel(matchBand(relativeMatch(0.3, 0.38)))).toBe("Strong match");
  });
});
