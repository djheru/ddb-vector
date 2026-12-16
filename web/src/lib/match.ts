/**
 * Titan V2 similarity is compressed: a named dish scores near 0.7, a good
 * description 0.3 to 0.45, and a search that has no real answer in the
 * catalog still returns rows at 0.18 to 0.3. A raw percentage would make every
 * result look poor, so the meter shows each result relative to the best result
 * of the search. That alone overstates a search with no real answer, so the
 * best similarity also sets a confidence: a loose search fills fewer segments
 * and does not use the word "match".
 */
export type MatchBand = "top" | "close" | "related";
export type MatchConfidence = "confident" | "loose";

export const METER_SEGMENTS = 5;
const LOOSE_SEGMENTS_MAX = 3;
const CONFIDENT_BEST_MIN = 0.3;
const CLOSE_BAND_MIN = 0.75;
const METER_MIN = 0.08;

/** 0..1, where 1 is the best result of the search. */
export const relativeMatch = (similarity: number, bestSimilarity: number): number => {
  if (bestSimilarity <= 0 || similarity <= 0) return METER_MIN;
  return Math.min(1, Math.max(METER_MIN, similarity / bestSimilarity));
};

/** Whether the best result of a search is a real answer or only the nearest row. */
export const matchConfidence = (bestSimilarity: number): MatchConfidence =>
  bestSimilarity >= CONFIDENT_BEST_MIN ? "confident" : "loose";

/** Only the best result is `top`. A near tie is `close`. */
export const matchBand = (relative: number): MatchBand => {
  if (relative >= 1) return "top";
  if (relative >= CLOSE_BAND_MIN) return "close";
  return "related";
};

const LABELS: Record<MatchConfidence, Record<MatchBand, string>> = {
  confident: { top: "Top match", close: "Close", related: "Related" },
  loose: { top: "Nearest", close: "Related", related: "Related" },
};

export const matchLabel = (band: MatchBand, confidence: MatchConfidence): string =>
  LABELS[confidence][band];

/** Filled segments, from 1 to `METER_SEGMENTS`. A loose search stops lower. */
export const meterFill = (relative: number, confidence: MatchConfidence): number => {
  const available = confidence === "confident" ? METER_SEGMENTS : LOOSE_SEGMENTS_MAX;
  return Math.max(1, Math.round(relative * available));
};
