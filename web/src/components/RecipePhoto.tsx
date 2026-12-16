import { useState } from "react";
import { COVER_TONE_CLASS, coverInitial, coverTone } from "../lib/covers";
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

/**
 * A recipe's own photo, or a type cover when it has none: the color of its
 * cuisine and the first letter of its name. A photo that fails to load falls
 * back to the cover. The parent must be `relative` and clip its overflow.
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

  if (ownPhoto) {
    return (
      <img
        src={ownPhoto}
        alt={describe ? `Photo of ${name}` : ""}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={cx("absolute inset-0 size-full object-cover", className)}
        onError={() => setFailedUrl(ownPhoto)}
      />
    );
  }

  return (
    // The name of the recipe is next to every cover, so the cover adds no text of its own.
    <span
      data-cover=""
      aria-hidden="true"
      className={cx(
        "@container-[size] absolute inset-0 block overflow-hidden",
        COVER_TONE_CLASS[coverTone(cuisine, recipeId)],
        className,
      )}
    >
      <span className="absolute inset-0 bg-linear-to-br from-white/10 via-transparent to-black/25" />
      <span className="absolute -right-[6cqmin] -top-[20cqmin] font-display text-[118cqmin] leading-none text-white/[0.09] select-none">
        {coverInitial(name)}
      </span>
    </span>
  );
};
