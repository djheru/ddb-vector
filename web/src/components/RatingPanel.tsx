import { Link, useLocation } from "react-router";
import { describeError } from "../api/errors";
import { useMyRating, useRateRecipe } from "../api/queries";
import type { Recipe } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { signInHref } from "../auth/redirect";
import { formatRating, ratingCountLabel } from "../lib/format";
import { InlineError } from "./Feedback";
import { RatingInput, RatingStars } from "./Stars";
import { useToast } from "./Toast";

/** The average, and the signed-in cook's own 1 to 5 star rating. */
export const RatingPanel = ({ recipe }: { readonly recipe: Recipe }) => {
  const { user, status } = useAuth();
  const location = useLocation();
  const mine = useMyRating(recipe.recipeId);
  const rate = useRateRecipe(recipe.recipeId);
  const notify = useToast();
  const rated = recipe.ratingCount > 0 && recipe.ratingAverage !== undefined;

  return (
    <section aria-labelledby="rating-heading" className="self-start rounded-panel border border-line bg-surface p-6 sm:p-7">
      <h2 id="rating-heading" className="text-subheading">
        Rating
      </h2>

      {rated && recipe.ratingAverage !== undefined ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="font-display text-title leading-none">
            {formatRating(recipe.ratingAverage)}
          </span>
          <div className="flex flex-col gap-1">
            <RatingStars value={recipe.ratingAverage} />
            <span className="text-sm text-ink-faint">{ratingCountLabel(recipe.ratingCount)}</span>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-ink-soft">No ratings yet. The first one sets the average.</p>
      )}

      <div className="mt-6 border-t border-line pt-5">
        {user && (
          <>
            <RatingInput
              legend={mine.data?.rating ? "Your rating" : "Rate this recipe"}
              value={rate.isPending ? rate.variables : mine.data?.rating}
              disabled={rate.isPending}
              onChange={(rating) =>
                rate.mutate(rating, {
                  onSuccess: () => notify("Rating saved"),
                })
              }
            />
            <p className="mt-2 text-sm text-ink-faint">You can change it at any time.</p>
            {rate.isError && (
              <div className="mt-3">
                <InlineError>{describeError(rate.error)}</InlineError>
              </div>
            )}
          </>
        )}
        {status === "signedOut" && (
          <p className="text-ink-soft">
            <Link
              to={signInHref(`${location.pathname}#rating-heading`)}
              className="font-semibold text-leaf underline underline-offset-4"
            >
              Sign in
            </Link>{" "}
            to rate this recipe.
          </p>
        )}
      </div>
    </section>
  );
};
