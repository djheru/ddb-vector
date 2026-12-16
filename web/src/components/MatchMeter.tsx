import { cx } from "../lib/cx";
import { matchBand, matchBandLabel, relativeMatch } from "../lib/match";

const SEGMENTS = 5;
const PERCENT = 100;

interface MatchMeterProps {
  readonly similarity: number;
  /** Similarity of the first, best result of this search. */
  readonly bestSimilarity: number;
  readonly className?: string;
}

/**
 * How close a result is to the best result of the search, as five pips and a
 * named band. It never shows the raw score: see lib/match.ts.
 */
export const MatchMeter = ({ similarity, bestSimilarity, className }: MatchMeterProps) => {
  const relative = relativeMatch(similarity, bestSimilarity);
  const filled = Math.max(1, Math.round(relative * SEGMENTS));
  const label = matchBandLabel(matchBand(relative));

  return (
    <div
      role="meter"
      aria-label="Match"
      aria-valuemin={0}
      aria-valuemax={PERCENT}
      aria-valuenow={Math.round(relative * PERCENT)}
      aria-valuetext={label}
      className={cx("inline-flex items-center gap-2.5", className)}
    >
      <span className="flex gap-1" aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, index) => (
          <span
            key={index}
            className={cx("h-2 w-4 rounded-full", index < filled ? "bg-leaf" : "bg-line")}
          />
        ))}
      </span>
      <span className="text-sm font-medium text-ink-soft">{label}</span>
    </div>
  );
};
