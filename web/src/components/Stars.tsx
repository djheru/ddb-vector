import { Star } from "lucide-react";
import { useId, useState } from "react";
import { cx } from "../lib/cx";
import { formatRating, ratingCountLabel } from "../lib/format";

const MAX_STARS = 5;
const STAR_VALUES = Array.from({ length: MAX_STARS }, (_, index) => index + 1);
const PERCENT = 100;

interface RatingBadgeProps {
  readonly ratingCount: number;
  readonly ratingAverage?: number;
  readonly className?: string;
}

/** One star and the number, for tiles and rows. */
export const RatingBadge = ({ ratingCount, ratingAverage, className }: RatingBadgeProps) => {
  if (ratingCount === 0 || ratingAverage === undefined) {
    return <span className={cx("text-ink-faint", className)}>No ratings yet</span>;
  }
  return (
    <span className={cx("inline-flex items-center gap-1.5", className)}>
      <Star className="size-4 fill-lamp-deep text-lamp-deep" aria-hidden="true" />
      <span className="font-semibold text-ink">{formatRating(ratingAverage)}</span>
      <span className="text-ink-faint">
        <span className="sr-only"> out of {MAX_STARS}, </span>({ratingCountLabel(ratingCount)})
      </span>
    </span>
  );
};

/** Five stars filled to the average, for the recipe page. */
export const RatingStars = ({ value, className }: { readonly value: number; readonly className?: string }) => {
  const fill = Math.min(PERCENT, Math.max(0, (value / MAX_STARS) * PERCENT));
  return (
    <span
      role="img"
      aria-label={`${formatRating(value)} out of ${MAX_STARS} stars`}
      className={cx("relative inline-flex", className)}
    >
      <span className="flex gap-0.5 text-line-strong" aria-hidden="true">
        {STAR_VALUES.map((star) => (
          <Star key={star} className="size-5" />
        ))}
      </span>
      <span
        className="absolute inset-y-0 left-0 flex gap-0.5 overflow-hidden text-lamp-deep"
        style={{ width: `${fill}%` }}
        aria-hidden="true"
      >
        {STAR_VALUES.map((star) => (
          <Star key={star} className="size-5 shrink-0 fill-lamp-deep" />
        ))}
      </span>
    </span>
  );
};

const STAR_LABELS: Record<number, string> = {
  1: "1 star",
  2: "2 stars",
  3: "3 stars",
  4: "4 stars",
  5: "5 stars",
};

interface RatingInputProps {
  readonly legend: string;
  readonly value?: number;
  readonly disabled?: boolean;
  readonly onChange: (rating: number) => void;
}

/** Five radio buttons drawn as stars. Arrow keys move between them. */
export const RatingInput = ({ legend, value, disabled = false, onChange }: RatingInputProps) => {
  const name = useId();
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? value ?? 0;

  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-sm font-semibold text-ink">{legend}</legend>
      <div className="flex gap-1" onMouseLeave={() => setPreview(null)}>
        {STAR_VALUES.map((star) => (
          <label
            key={star}
            className="cursor-pointer rounded-md p-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-leaf has-[:disabled]:cursor-not-allowed"
            onMouseEnter={() => setPreview(star)}
          >
            <input
              type="radio"
              name={name}
              value={star}
              checked={value === star}
              onChange={() => onChange(star)}
              className="sr-only"
            />
            <Star
              className={cx(
                "size-8 transition-colors duration-100",
                star <= shown ? "fill-lamp-deep text-lamp-deep" : "text-line-strong",
              )}
              aria-hidden="true"
            />
            <span className="sr-only">{STAR_LABELS[star]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
};
