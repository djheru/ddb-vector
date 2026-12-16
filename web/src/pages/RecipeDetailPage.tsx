import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { describeError, isApiError } from "../api/errors";
import { useDeleteRecipe, useRecipe } from "../api/queries";
import type { Recipe } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { Button, ButtonLink } from "../components/Button";
import { Comments } from "../components/Comments";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorPanel, TextSkeleton } from "../components/Feedback";
import { RatingPanel } from "../components/RatingPanel";
import { RecipePhoto } from "../components/RecipePhoto";
import { RatingBadge } from "../components/Stars";
import { useToast } from "../components/Toast";
import { cuisineLabel } from "../lib/cuisines";
import { cx } from "../lib/cx";
import { authorLabel, formatDate, formatMinutes } from "../lib/format";
import { searchHref } from "../lib/searchParams";
import { usePageTitle } from "../lib/usePageTitle";

const HeroSkeleton = () => (
  <div role="status" aria-label="Loading the recipe">
    <div className="min-h-[22rem] animate-pulse-soft rounded-panel bg-sunken sm:min-h-[26rem] lg:min-h-[30rem]" />
    <TextSkeleton lines={4} className="mt-10 max-w-2xl" />
  </div>
);

interface FactProps {
  readonly label: string;
  readonly value: string;
}

const Fact = ({ label, value }: FactProps) => (
  <div className="flex flex-col-reverse items-center gap-0.5 px-4 sm:px-6">
    <dt className="text-sm text-rail-text/75">{label}</dt>
    <dd className="font-display text-2xl text-rail-text sm:text-[1.75rem]">{value}</dd>
  </div>
);

const FACT_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
};

/** Times and servings are optional in the API. A missing one is left out, not shown as zero. */
const factsOf = (recipe: Recipe): { label: string; value: string }[] => [
  ...(recipe.prepTimeMinutes !== undefined
    ? [{ label: "Prep", value: formatMinutes(recipe.prepTimeMinutes) }]
    : []),
  ...(recipe.cookTimeMinutes !== undefined
    ? [{ label: "Cook", value: formatMinutes(recipe.cookTimeMinutes) }]
    : []),
  ...(recipe.servings !== undefined ? [{ label: "Serves", value: String(recipe.servings) }] : []),
];

const Hero = ({ recipe }: { readonly recipe: Recipe }) => {
  const added = formatDate(recipe.createdAt);
  const facts = factsOf(recipe);
  return (
    <header className="on-dark relative isolate flex min-h-[22rem] items-end overflow-hidden rounded-panel bg-rail text-rail-text sm:min-h-[26rem] lg:min-h-[30rem]">
      <RecipePhoto
        recipeId={recipe.recipeId}
        name={recipe.name}
        cuisine={recipe.cuisine}
        imageUrl={recipe.imageUrl}
        describe
        eager
        className="-z-20"
      />
      <span aria-hidden="true" className="photo-scrim absolute inset-0 -z-10" />
      <div className="grid w-full items-end gap-6 p-6 sm:p-10 xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="animate-rise">
          <ul className="flex flex-wrap gap-2" aria-label="Cuisine and dietary tags">
            <li>
              <Link
                to={searchHref({
                  q: `${recipe.cuisine} cooking`,
                  cuisineMode: "include",
                  cuisines: [recipe.cuisine],
                })}
                className="glass block rounded-full px-3.5 py-1 text-sm font-medium text-rail-text hover:text-lamp"
              >
                {cuisineLabel(recipe.cuisine)}
              </Link>
            </li>
            {(recipe.dietary ?? []).map((tag) => (
              <li key={tag} className="glass rounded-full px-3.5 py-1 text-sm text-rail-text">
                {cuisineLabel(tag)}
              </li>
            ))}
          </ul>
          <h1 className="mt-4 max-w-[20ch] text-[2.5rem] leading-[1.05] sm:text-title lg:text-display">
            {recipe.name}
          </h1>
          <p className="mt-3 text-rail-text/85">
            By {authorLabel(recipe.ownerName)}
            {added !== "" && (
              <>
                , added <time dateTime={recipe.createdAt}>{added}</time>
              </>
            )}
          </p>
        </div>
        {facts.length > 0 && (
          <dl
            className={cx(
              "glass grid divide-x divide-white/15 rounded-photo py-4",
              FACT_COLUMNS[facts.length],
            )}
          >
            {facts.map((fact) => (
              <Fact key={fact.label} label={fact.label} value={fact.value} />
            ))}
          </dl>
        )}
      </div>
    </header>
  );
};

/** Mise en place: tick each ingredient as it goes on the counter. */
const Ingredients = ({ recipe }: { readonly recipe: Recipe }) => {
  const [ready, setReady] = useState<ReadonlySet<number>>(new Set());
  const total = recipe.ingredients.length;

  const toggle = (index: number): void =>
    setReady((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <section aria-labelledby="ingredients-heading" className="lg:sticky lg:top-24 lg:self-start">
      <h2 id="ingredients-heading" className="text-heading">
        Ingredients
      </h2>
      <p className="mt-1.5 text-ink-faint">Tick each one as you set it out.</p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {recipe.ingredients.map((ingredient, index) => {
          const checked = ready.has(index);
          return (
            <li key={`${ingredient.name}-${index}`}>
              <label className="flex cursor-pointer items-baseline gap-3.5 py-3">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(index)}
                  className="size-[1.125rem] shrink-0 translate-y-0.5 cursor-pointer accent-leaf"
                />
                <span className={cx("transition-colors duration-150", checked && "text-ink-faint line-through")}>
                  <span className="font-semibold">
                    {ingredient.amount} {ingredient.unit}
                  </span>{" "}
                  {ingredient.name}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex min-h-9 items-center justify-between gap-3 text-sm text-ink-faint">
        <p role="status">
          {ready.size} of {total} set out
        </p>
        {ready.size > 0 && (
          <Button variant="quiet" size="sm" onClick={() => setReady(new Set())}>
            Clear ticks
          </Button>
        )}
      </div>
    </section>
  );
};

const Method = ({ recipe }: { readonly recipe: Recipe }) => (
  <section aria-labelledby="method-heading">
    <h2 id="method-heading" className="text-heading">
      Method
    </h2>
    <ol className="mt-5 flex flex-col gap-7">
      {recipe.steps.map((step, index) => (
        <li key={index} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[4rem_minmax(0,1fr)]">
          <span aria-hidden="true" className="font-display text-[2.5rem] leading-none text-lamp-deep sm:text-title">
            {index + 1}
          </span>
          <p className="max-w-[62ch] pt-1 text-lead text-ink">
            <span className="sr-only">Step {index + 1}: </span>
            {step}
          </p>
        </li>
      ))}
    </ol>
  </section>
);

const OwnerTools = ({ recipe }: { readonly recipe: Recipe }) => {
  const [confirming, setConfirming] = useState(false);
  const remove = useDeleteRecipe(recipe.recipeId);
  const navigate = useNavigate();
  const notify = useToast();

  return (
    <div className="flex flex-wrap gap-2.5">
      <ButtonLink to={`/recipes/${recipe.recipeId}/edit`} variant="outline" size="sm">
        <Pencil className="size-4" aria-hidden="true" />
        Edit recipe
      </ButtonLink>
      <Button
        variant="quiet"
        size="sm"
        className="text-chili hover:bg-chili-soft hover:text-chili"
        onClick={() => {
          remove.reset();
          setConfirming(true);
        }}
      >
        <Trash2 className="size-4" aria-hidden="true" />
        Delete recipe
      </Button>
      <ConfirmDialog
        open={confirming}
        title={`Delete “${recipe.name}”?`}
        body="The recipe, its photo, its ratings, and its comments are removed for everyone. This cannot be undone."
        confirmLabel="Delete recipe"
        busy={remove.isPending}
        error={remove.isError ? describeError(remove.error) : undefined}
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              notify("Recipe deleted");
              navigate("/me/recipes");
            },
          })
        }
      />
    </div>
  );
};

export const RecipeDetailPage = () => {
  const { recipeId = "" } = useParams();
  const { user } = useAuth();
  const query = useRecipe(recipeId);
  usePageTitle(query.data?.name ?? "Recipe");

  if (query.isPending) return <HeroSkeleton />;

  if (query.isError) {
    const missing =
      isApiError(query.error) && (query.error.kind === "not_found" || query.error.kind === "validation");
    return missing ? (
      <EmptyState
        title="This recipe is not in the catalog"
        body="The link may be wrong, or the cook who added the recipe deleted it."
        action={
          <ButtonLink to="/recipes" variant="primary">
            Browse all recipes
          </ButtonLink>
        }
      />
    ) : (
      <ErrorPanel
        title="The recipe did not load"
        message={describeError(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const recipe = query.data;
  const isOwner = user !== null && recipe.ownerId === user.userId;

  return (
    <article>
      <Hero recipe={recipe} />

      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <a href="#rating-heading" className="text-ink-soft underline-offset-4 hover:underline">
          <RatingBadge ratingCount={recipe.ratingCount} ratingAverage={recipe.ratingAverage} />
        </a>
        {isOwner && <OwnerTools recipe={recipe} />}
      </div>

      {recipe.imageUrl === undefined && (
        <p className="mt-3 text-sm text-ink-faint">
          The photo is a cover for {cuisineLabel(recipe.cuisine)} recipes. This dish has no photo of
          its own yet.
          {isOwner && (
            <>
              {" "}
              <Link
                to={`/recipes/${recipe.recipeId}/edit`}
                className="font-semibold text-leaf underline underline-offset-4"
              >
                Add your photo
              </Link>
            </>
          )}
        </p>
      )}

      <p className="mt-8 max-w-[64ch] text-xl leading-relaxed text-ink-soft sm:text-[1.375rem]">
        {recipe.description}
      </p>

      <div className="mt-12 grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Ingredients recipe={recipe} />
        <Method recipe={recipe} />
      </div>

      <div className="mt-16 grid gap-x-16 gap-y-12 border-t border-line pt-12 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <RatingPanel recipe={recipe} />
        <Comments recipeId={recipe.recipeId} />
      </div>
    </article>
  );
};
