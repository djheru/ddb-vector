import { describe, expect, it } from "vitest";
import {
  matchBand,
  matchConfidence,
  matchLabel,
  METER_SEGMENTS,
  meterFill,
  relativeMatch,
} from "./match";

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

describe("matchConfidence", () => {
  // Values from the Dev catalog: a named dish scores near 0.7, a good
  // description 0.31 to 0.43, and a search with no real answer 0.18 to 0.3.
  it.each([
    [0.7, "confident"],
    [0.31, "confident"],
    [0.3, "confident"],
    [0.298, "loose"],
    [0.21, "loose"],
    [0, "loose"],
  ] as const)("a best similarity of %f makes the search %s", (best, confidence) => {
    expect(matchConfidence(best)).toBe(confidence);
  });
});

describe("matchBand", () => {
  it.each([
    [1, "top"],
    [0.998, "close"],
    [0.75, "close"],
    [0.74, "related"],
    [0.08, "related"],
  ] as const)("%f is %s", (relative, band) => {
    expect(matchBand(relative)).toBe(band);
  });

  it("gives the top band to the best result only, so two near ties do not both lead", () => {
    expect(matchBand(relativeMatch(0.426, 0.426))).toBe("top");
    expect(matchBand(relativeMatch(0.425, 0.426))).toBe("close");
  });
});

describe("matchLabel", () => {
  it("names the bands of a confident search", () => {
    expect(matchLabel("top", "confident")).toBe("Top match");
    expect(matchLabel("close", "confident")).toBe("Close");
    expect(matchLabel("related", "confident")).toBe("Related");
  });

  it("does not call any result of a loose search a match", () => {
    expect(matchLabel("top", "loose")).toBe("Nearest");
    expect(matchLabel("close", "loose")).toBe("Related");
    expect(matchLabel("related", "loose")).toBe("Related");
  });
});

describe("meterFill", () => {
  it("fills every segment for the best result of a confident search", () => {
    expect(meterFill(1, "confident")).toBe(METER_SEGMENTS);
  });

  it("fills in proportion to the best result", () => {
    expect(meterFill(0.6, "confident")).toBe(3);
  });

  it("stops at three segments in a loose search, also for its best result", () => {
    expect(meterFill(1, "loose")).toBe(3);
    expect(meterFill(0.6, "loose")).toBe(2);
  });

  it("always fills one segment", () => {
    expect(meterFill(0.08, "confident")).toBe(1);
    expect(meterFill(0.08, "loose")).toBe(1);
  });
});
