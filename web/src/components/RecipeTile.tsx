import { Clock, Users } from "lucide-react";
import { Link } from "react-router";
import type { RecipeSummary } from "../api/types";
import { cuisineLabel } from "../lib/cuisines";
import { cx } from "../lib/cx";
import { formatMinutes, totalMinutes } from "../lib/format";
import { RecipePhoto } from "./RecipePhoto";
import { RatingBadge } from "./Stars";

interface RecipeTileProps {
  readonly recipe: RecipeSummary;
  readonly className?: string;
  /** The first row of a page loads its photos at once. */
  readonly eager?: boolean;
  /** The level of the name, so the outline of each page has no gap. */
  readonly headingLevel?: 2 | 3;
}

const HEADING_TAG = { 2: "h2", 3: "h3" } as const;

/** A recipe as a cover: the photo carries the name, and one quiet line sits under it. */
export const RecipeTile = ({ recipe, className, eager, headingLevel = 3 }: RecipeTileProps) => {
  const minutes = totalMinutes(recipe);
  const Heading = HEADING_TAG[headingLevel];
  return (
    // `relative` keeps the screen-reader-only text inside the tile. Without it, a
    // sideways scroller does not clip that text and the page grows wider.
    <article className={cx("group relative min-w-0", className)}>
      <Link
        to={`/recipes/${recipe.recipeId}`}
        className="relative block aspect-[4/5] overflow-hidden rounded-photo bg-rail"
      >
        <RecipePhoto
          recipeId={recipe.recipeId}
          name={recipe.name}
          cuisine={recipe.cuisine}
          imageUrl={recipe.imageUrl}
          eager={eager}
          className="transition-transform duration-500 ease-out group-hover:scale-[1.04]"
        />
        <span aria-hidden="true" className="photo-scrim absolute inset-0" />
        {recipe.cuisine && (
          <span className="glass absolute left-3 top-3 rounded-full px-3 py-1 text-[0.8125rem] font-medium text-rail-text">
            {cuisineLabel(recipe.cuisine)}
          </span>
        )}
        <Heading className="absolute inset-x-0 bottom-0 line-clamp-3 p-4 text-[1.375rem] leading-[1.15] text-rail-text sm:text-2xl">
          {recipe.name}
        </Heading>
      </Link>
      {/* A tile with no ratings says nothing about them. The recipe page invites the first one. */}
      <p className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-sm text-ink-soft">
        {recipe.ratingCount > 0 && (
          <RatingBadge ratingCount={recipe.ratingCount} ratingAverage={recipe.ratingAverage} />
        )}
        {minutes !== undefined && (
          <span className="inline-flex items-center gap-1.5">
            <Clock className="size-4 text-ink-faint" aria-hidden="true" />
            {formatMinutes(minutes)}
          </span>
        )}
        {recipe.servings !== undefined && (
          <span className="inline-flex items-center gap-1.5">
            <Users className="size-4 text-ink-faint" aria-hidden="true" />
            {recipe.servings}
            <span className="sr-only"> {recipe.servings === 1 ? "serving" : "servings"}</span>
          </span>
        )}
      </p>
    </article>
  );
};
