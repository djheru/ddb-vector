import { cx } from "../lib/cx";
import {
  matchBand,
  matchConfidence,
  matchLabel,
  METER_SEGMENTS,
  meterFill,
  relativeMatch,
} from "../lib/match";

interface MatchMeterProps {
  readonly similarity: number;
  /** Similarity of the first, best result of this search. */
  readonly bestSimilarity: number;
  readonly className?: string;
}

/**
 * How close a result is to the best result of the search, as five segments
 * and a named band. A search with no close result fills fewer segments. It
 * never shows the raw score: see lib/match.ts.
 */
export const MatchMeter = ({ similarity, bestSimilarity, className }: MatchMeterProps) => {
  const relative = relativeMatch(similarity, bestSimilarity);
  const confidence = matchConfidence(bestSimilarity);
  const filled = meterFill(relative, confidence);
  const label = matchLabel(matchBand(relative), confidence);

  return (
    <div
      role="meter"
      aria-label="Match"
      aria-valuemin={0}
      aria-valuemax={METER_SEGMENTS}
      aria-valuenow={filled}
      aria-valuetext={label}
      className={cx("inline-flex items-center gap-2.5", className)}
    >
      <span className="flex gap-1" aria-hidden="true">
        {Array.from({ length: METER_SEGMENTS }, (_, index) => (
          <span
            key={index}
            className={cx("h-2 w-4 rounded-full", index < filled ? "bg-leaf" : "bg-line-strong/45")}
          />
        ))}
      </span>
      <span className="text-sm font-medium text-ink-soft">{label}</span>
    </div>
  );
};
