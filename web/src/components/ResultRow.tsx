import { Clock, Users } from "lucide-react";
import { Link } from "react-router";
import type { SearchResult } from "../api/types";
import { cuisineLabel } from "../lib/cuisines";
import { authorLabel, servingsLabel, timeBreakdown } from "../lib/format";
import { MatchMeter } from "./MatchMeter";
import { RecipePhoto } from "./RecipePhoto";
import { RatingBadge } from "./Stars";

interface ResultRowProps {
  readonly result: SearchResult;
  readonly bestSimilarity: number;
  /** The level of the name, so the outline of each page has no gap. */
  readonly headingLevel?: 2 | 3;
}

const HEADING_TAG = { 2: "h2", 3: "h3" } as const;

/** A ranked search result. Results are a list because their order is the answer. */
export const ResultRow = ({ result, bestSimilarity, headingLevel = 3 }: ResultRowProps) => {
  const times = timeBreakdown(result);
  const Heading = HEADING_TAG[headingLevel];
  return (
    <article className="group relative flex gap-4 py-5 sm:gap-6">
      <div className="relative size-24 shrink-0 overflow-hidden rounded-photo bg-rail sm:size-36">
        <RecipePhoto
          recipeId={result.recipeId}
          name={result.name}
          cuisine={result.cuisine}
          imageUrl={result.imageUrl}
          className="transition-transform duration-500 ease-out group-hover:scale-[1.05]"
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Heading className="text-[1.375rem] leading-tight sm:text-[1.625rem]">
          {/* The stretched link makes the whole row one target. */}
          <Link to={`/recipes/${result.recipeId}`} className="after:absolute after:inset-0">
            {result.name}
          </Link>
        </Heading>
        <p className="text-sm text-ink-faint">
          {result.cuisine ? `${cuisineLabel(result.cuisine)}, by ` : "By "}
          {authorLabel(result.ownerName)}
        </p>
        {result.description && (
          <p className="line-clamp-2 max-w-[68ch] text-ink-soft">{result.description}</p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 pt-1.5 text-sm text-ink-soft">
          <MatchMeter similarity={result.similarity} bestSimilarity={bestSimilarity} />
          {result.ratingCount > 0 && (
            <RatingBadge ratingCount={result.ratingCount} ratingAverage={result.ratingAverage} />
          )}
          {times !== undefined && (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-4 text-ink-faint" aria-hidden="true" />
              {times}
            </span>
          )}
          {result.servings !== undefined && (
            <span className="inline-flex items-center gap-1.5">
              <Users className="size-4 text-ink-faint" aria-hidden="true" />
              {servingsLabel(result.servings)}
            </span>
          )}
        </div>
      </div>
    </article>
  );
};
