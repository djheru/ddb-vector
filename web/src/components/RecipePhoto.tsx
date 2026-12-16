import { useState } from "react";
import { cuisinePhoto, stableIndex } from "../lib/cuisines";
import { cx } from "../lib/cx";

interface RecipePhotoProps {
  readonly recipeId: string;
  readonly name: string;
  readonly cuisine?: string;
  readonly imageUrl?: string;
  /** True when the photo carries meaning of its own, as in the detail hero. */
  readonly describe?: boolean;
  readonly eager?: boolean;
  readonly className?: string;
}

interface Framing {
  readonly zoom: number;
  /** -1 to 1: how far the enlarged photo slides toward an edge. */
  readonly shiftX: number;
  readonly shiftY: number;
  readonly mirror: boolean;
}

// One stock photo serves every recipe of a cuisine. Each recipe crops it in
// its own way, so a row of covers does not show the same picture twice.
const COVER_FRAMINGS: readonly Framing[] = [
  { zoom: 1, shiftX: 0, shiftY: 0, mirror: false },
  { zoom: 1.45, shiftX: 0.8, shiftY: 0.5, mirror: true },
  { zoom: 1.25, shiftX: -0.9, shiftY: -0.6, mirror: false },
  { zoom: 1.6, shiftX: 0, shiftY: 0.9, mirror: true },
  { zoom: 1.35, shiftX: 0.7, shiftY: -0.8, mirror: false },
  { zoom: 1.12, shiftX: -0.5, shiftY: 0.4, mirror: true },
];

const PERCENT = 100;

/**
 * An enlarged photo can slide by half of its extra size before an edge shows.
 * The shift is a share of that distance, so the frame always stays covered.
 */
const framingStyle = ({ zoom, shiftX, shiftY, mirror }: Framing) => {
  const reach = ((zoom - 1) / 2) * PERCENT;
  return {
    transform: `translate(${shiftX * reach}%, ${shiftY * reach}%) scale(${mirror ? -zoom : zoom}, ${zoom})`,
  };
};

/**
 * A recipe's own photo, or the cover for its cuisine. A photo that fails to
 * load falls back to the cover. The parent must be `relative` and clip its
 * overflow.
 */
export const RecipePhoto = ({
  recipeId,
  name,
  cuisine,
  imageUrl,
  describe = false,
  eager = false,
  className,
}: RecipePhotoProps) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const ownPhoto = imageUrl !== undefined && imageUrl !== failedUrl ? imageUrl : undefined;
  const framing = COVER_FRAMINGS[stableIndex(recipeId, COVER_FRAMINGS.length)];
  const coverStyle = ownPhoto || !framing ? undefined : framingStyle(framing);

  return (
    <>
      <img
        src={ownPhoto ?? cuisinePhoto(cuisine, recipeId)}
        alt={ownPhoto && describe ? `Photo of ${name}` : ""}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={cx("absolute inset-0 size-full object-cover", className)}
        style={coverStyle}
        onError={() => {
          if (ownPhoto) setFailedUrl(ownPhoto);
        }}
      />
      {!ownPhoto && <span aria-hidden="true" className="cover-wash absolute inset-0" />}
    </>
  );
};
