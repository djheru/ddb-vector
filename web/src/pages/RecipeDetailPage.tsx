import { ChefHat, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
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
import { readCookState, toggleTick, writeCookState } from "../lib/cookParams";
import { cuisineLabel } from "../lib/cuisines";
import { cx } from "../lib/cx";
import { authorLabel, formatDate, formatMinutes } from "../lib/format";
import { searchHref } from "../lib/searchParams";
import { usePageTitle } from "../lib/usePageTitle";
import { useWakeLock } from "../lib/useWakeLock";
import type { WakeLockStatus } from "../lib/useWakeLock";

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
                to={searchHref({ q: "", cuisineMode: "include", cuisines: [recipe.cuisine] })}
                className="glass flex min-h-7 items-center rounded-full px-3.5 text-sm font-medium text-rail-text hover:text-lamp pointer-coarse:min-h-11"
              >
                {cuisineLabel(recipe.cuisine)}
              </Link>
            </li>
            {(recipe.dietary ?? []).map((tag) => (
              <li
                key={tag}
                className="glass flex min-h-7 items-center rounded-full px-3.5 text-sm text-rail-text pointer-coarse:min-h-11"
              >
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

/** "Prep 10 min, cook 20 min, serves 4." One line, because the hero and its facts are not in cook mode. */
const factLine = (recipe: Recipe): string => {
  const line = factsOf(recipe)
    .map(({ label, value }) => `${label.toLowerCase()} ${value}`)
    .join(", ");
  return line === "" ? "" : `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
};

const WAKE_TEXT: Record<WakeLockStatus, string> = {
  idle: "",
  held: "The screen stays on.",
  unsupported: "This browser cannot keep the screen on.",
  refused: "This browser cannot keep the screen on.",
};

interface CookHeaderProps {
  readonly recipe: Recipe;
  readonly wake: WakeLockStatus;
  /** The search part of the address of the full recipe, with the ticks of this moment. */
  readonly leaveSearch: string;
  readonly headingRef: Ref<HTMLHeadingElement>;
}

/** Cook mode has no photo, no tags, and no author line: the page is read from the counter, at arm's length. */
const CookHeader = ({ recipe, wake, leaveSearch, headingRef }: CookHeaderProps) => {
  const times = factLine(recipe);
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5 border-b border-line pb-7">
      <div className="min-w-0">
        <p className="font-semibold text-leaf">Cook mode</p>
        <h1 ref={headingRef} tabIndex={-1} className="mt-1 text-heading sm:text-title">
          {recipe.name}
        </h1>
        {times !== "" && <p className="mt-2.5 text-lead text-ink-soft">{times}</p>}
        <p role="status" className="mt-1 min-h-6 text-ink-faint">
          {WAKE_TEXT[wake]}
        </p>
      </div>
      {/* `replace`: the full recipe takes the place of cook mode, and it has the ticks of cook mode. */}
      <ButtonLink to={{ search: leaveSearch }} replace variant="outline">
        Leave cook mode
      </ButtonLink>
    </header>
  );
};

interface IngredientsProps {
  readonly recipe: Recipe;
  readonly have: ReadonlySet<number>;
  readonly cooking: boolean;
  readonly onToggle: (index: number) => void;
  readonly onClear: () => void;
}

/** The ingredients. In cook mode, a cook ticks each one as it goes on the counter. */
const Ingredients = ({ recipe, have, cooking, onToggle, onClear }: IngredientsProps) => {
  const total = recipe.ingredients.length;
  return (
    <section aria-labelledby="ingredients-heading" className="lg:sticky lg:top-24 lg:self-start">
      <h2 id="ingredients-heading" className="text-heading">
        Ingredients
      </h2>
      <p className="mt-1.5 text-ink-faint">Tick each one as you set it out.</p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {recipe.ingredients.map((ingredient, index) => {
          const checked = have.has(index);
          return (
            <li key={`${ingredient.name}-${index}`}>
              <label
                className={cx(
                  "flex cursor-pointer items-baseline gap-3.5",
                  cooking ? "py-4 text-xl" : "py-3",
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(index)}
                  className={cx(
                    "shrink-0 cursor-pointer accent-leaf",
                    cooking ? "size-6 translate-y-1" : "size-[1.125rem] translate-y-0.5",
                  )}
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
      <div className="mt-3 flex min-h-9 items-center justify-between gap-3 text-sm text-ink-faint pointer-coarse:min-h-11">
        <p role="status">
          {have.size} of {total} set out
        </p>
        {have.size > 0 && (
          <Button variant="quiet" size="sm" onClick={onClear}>
            Clear ticks
          </Button>
        )}
      </div>
    </section>
  );
};

interface MethodProps {
  readonly recipe: Recipe;
  readonly cooking: boolean;
}

const Method = ({ recipe, cooking }: MethodProps) => (
  <section aria-labelledby="method-heading">
    <h2 id="method-heading" className="text-heading">
      Method
    </h2>
    <ol className={cx("mt-5 flex flex-col", cooking ? "gap-10" : "gap-7")}>
      {recipe.steps.map((step, index) => (
        <li key={index} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[4rem_minmax(0,1fr)]">
          <span aria-hidden="true" className="font-display text-[2.5rem] leading-none text-lamp-deep sm:text-title">
            {index + 1}
          </span>
          <p
            className={cx(
              "pt-1 text-ink",
              // Larger in cook mode, and a shorter line, so the measure stays near 45 characters.
              cooking ? "max-w-[34ch] text-[1.375rem] leading-[1.5] sm:text-[1.625rem]" : "max-w-[62ch] text-lead",
            )}
          >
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

interface RecipeViewProps {
  readonly recipe: Recipe;
  readonly isOwner: boolean;
}

const BODY_GRID = "grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]";

/**
 * The full recipe, or cook mode (`?cook=1`): the ingredients and the method
 * only, in larger type, with the screen kept on. The ticks (`?have=0.2`) are
 * in the address in both views.
 */
const RecipeView = ({ recipe, isOwner }: RecipeViewProps) => {
  const [params, setParams] = useSearchParams();
  const { cooking, have } = readCookState(params, recipe.ingredients.length);
  const wake = useWakeLock(cooking);

  const searchFor = (next: { cooking: boolean; have: ReadonlySet<number> }): string =>
    writeCookState(params, next).toString();
  // A tick takes the place of the entry in the history: Back does not go through the ticks one by one.
  const setHave = (next: ReadonlySet<number>): void =>
    setParams(writeCookState(params, { cooking, have: next }), { replace: true, preventScrollReset: true });

  // The view changes under the reader. Each view starts at its top, and the
  // focus goes to a thing that is still on the page.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const startRef = useRef<HTMLAnchorElement>(null);
  const wasCooking = useRef(cooking);
  useEffect(() => {
    if (wasCooking.current === cooking) return;
    wasCooking.current = cooking;
    (cooking ? headingRef.current : startRef.current)?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [cooking]);

  const body = (
    <div className={BODY_GRID}>
      <Ingredients
        recipe={recipe}
        have={have}
        cooking={cooking}
        onToggle={(index) => setHave(toggleTick(have, index))}
        onClear={() => setHave(new Set())}
      />
      <Method recipe={recipe} cooking={cooking} />
    </div>
  );

  if (cooking) {
    return (
      <article>
        <CookHeader
          recipe={recipe}
          wake={wake}
          leaveSearch={searchFor({ cooking: false, have })}
          headingRef={headingRef}
        />
        <div className="mt-10">{body}</div>
      </article>
    );
  }

  return (
    <article>
      <Hero recipe={recipe} />

      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <a
          href="#rating-heading"
          className="inline-flex items-center text-ink-soft underline-offset-4 hover:underline pointer-coarse:min-h-11"
        >
          <RatingBadge ratingCount={recipe.ratingCount} ratingAverage={recipe.ratingAverage} />
        </a>
        <div className="flex flex-wrap items-center gap-2.5">
          {/* A new entry in the history, so Back leaves cook mode. */}
          <ButtonLink ref={startRef} to={{ search: searchFor({ cooking: true, have }) }} variant="lamp">
            <ChefHat className="size-[1.125rem]" aria-hidden="true" />
            Start cooking
          </ButtonLink>
          {isOwner && <OwnerTools recipe={recipe} />}
        </div>
      </div>

      {isOwner && recipe.imageUrl === undefined && (
        <p className="mt-3 text-sm text-ink-faint">
          This recipe has no photo yet.{" "}
          <Link
            to={`/recipes/${recipe.recipeId}/edit`}
            className="inline-flex items-center font-semibold text-leaf underline underline-offset-4 pointer-coarse:min-h-11"
          >
            Add your photo
          </Link>
        </p>
      )}

      <p className="mt-8 max-w-[64ch] text-xl leading-relaxed text-ink-soft sm:text-[1.375rem]">
        {recipe.description}
      </p>

      <div className="mt-12">{body}</div>

      <div className={cx("mt-16 border-t border-line pt-12", BODY_GRID)}>
        <RatingPanel recipe={recipe} />
        <Comments recipeId={recipe.recipeId} />
      </div>
    </article>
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
        headingLevel={1}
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
        headingLevel={1}
        title="The recipe did not load"
        message={describeError(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const recipe = query.data;
  return <RecipeView recipe={recipe} isOwner={user !== null && recipe.ownerId === user.userId} />;
};
