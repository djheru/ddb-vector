/**
 * Titan V2 similarity is compressed: a very good match is often near 0.3. A
 * raw percentage would make every result look poor. The meter therefore shows
 * each result relative to the best result of the search.
 */
export type MatchBand = "closest" | "strong" | "related";

const STRONG_BAND_MIN = 0.72;
const CLOSEST_BAND_MIN = 0.9;
const METER_MIN = 0.08;

/** 0..1, where 1 is the best result of the search. */
export const relativeMatch = (similarity: number, bestSimilarity: number): number => {
  if (bestSimilarity <= 0 || similarity <= 0) return METER_MIN;
  return Math.min(1, Math.max(METER_MIN, similarity / bestSimilarity));
};

export const matchBand = (relative: number): MatchBand => {
  if (relative >= CLOSEST_BAND_MIN) return "closest";
  if (relative >= STRONG_BAND_MIN) return "strong";
  return "related";
};

const BAND_LABELS: Record<MatchBand, string> = {
  closest: "Closest match",
  strong: "Strong match",
  related: "Related",
};

export const matchBandLabel = (band: MatchBand): string => BAND_LABELS[band];
