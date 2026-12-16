import { Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { describeError } from "../api/errors";
import { useCuisineCounts, useRecipeList, useRecipeSearch } from "../api/queries";
import type { Recipe } from "../api/types";
import { Button, ButtonLink } from "../components/Button";
import { EmptyState, ErrorPanel, RowSkeleton, TileGridSkeleton } from "../components/Feedback";
import { CONTROL_CLASS } from "../components/Field";
import { FilterSheet } from "../components/FilterSheet";
import { RecipeTile } from "../components/RecipeTile";
import { ResultRow } from "../components/ResultRow";
import { SearchFilters } from "../components/SearchFilters";
import type { CuisineChoices } from "../components/SearchFilters";
import { EXAMPLE_CRAVINGS } from "../lib/cravings";
import { cuisineLabel } from "../lib/cuisines";
import { cx } from "../lib/cx";
import { formatMinutes } from "../lib/format";
import { matchConfidence } from "../lib/match";
import {
  activeFilterCount,
  EMPTY_SEARCH,
  isSearchable,
  parseSearchState,
  QUERY_MAX_LENGTH,
  searchHref,
  toListFilters,
  toSearchParams,
} from "../lib/searchParams";
import type { SearchState } from "../lib/searchParams";
import { FILTERS_BESIDE_RESULTS_QUERY, useMediaQuery } from "../lib/useMediaQuery";
import { usePageTitle } from "../lib/usePageTitle";

const PAGE_SIZE_PARAM = "pageSize";
const PAGE_SIZE_CHOICES = [12, 24, 48] as const;
const PAGE_SIZE_DEFAULT = 24;
const PAGE_SIZE_MAX = 50;
const SKELETON_ROWS = 4;
const SKELETON_TILES = 8;
// The grid follows the width of its own column, because the filters can stand beside it.
const TILE_GRID = "grid grid-cols-2 gap-x-5 gap-y-8 @xl:grid-cols-3 @4xl:grid-cols-4 @6xl:grid-cols-5";
const EAGER_TILES = 4;
const OTHER_LETTERS = "#";
const EMPTY_STATE_EXAMPLES = 3;
/**
 * A short list shows no letters: with a recipe or two for each letter, the
 * letters are noise. From this number of loaded recipes, each first letter
 * opens with a heading.
 */
export const LETTER_HEADINGS_MIN_RECIPES = 30;
const PAGE_HEADING = "text-[1.75rem] leading-[1.15] sm:text-heading";

const parsePageSize = (raw: string | null): number => {
  const value = raw !== null && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return value >= 1 && value <= PAGE_SIZE_MAX ? value : PAGE_SIZE_DEFAULT;
};

interface UrlState {
  readonly search: SearchState;
  readonly pageSize: number;
}

const readUrlState = (params: URLSearchParams): UrlState => ({
  search: parseSearchState(params),
  pageSize: parsePageSize(params.get(PAGE_SIZE_PARAM)),
});

const writeUrlState = ({ search, pageSize }: UrlState): URLSearchParams => {
  const params = toSearchParams(search);
  if (pageSize !== PAGE_SIZE_DEFAULT) params.set(PAGE_SIZE_PARAM, String(pageSize));
  return params;
};

/**
 * The page's state, kept in the address so a search can be shared.
 *
 * The address is the only source of this state. Do not keep a copy in
 * component state: a copy and the address can disagree after the back button.
 * A change shows at once because the router does not use transitions
 * (`ROUTER_USES_TRANSITIONS`), so the next click builds on this one.
 */
const useUrlState = (): [UrlState, (next: UrlState, replace: boolean) => void] => {
  const [params, setParams] = useSearchParams();
  const value = useMemo(() => readUrlState(params), [params]);

  const apply = (next: UrlState, replace: boolean): void => {
    setParams(writeUrlState(next), { replace });
  };

  return [value, apply];
};

interface LetterGroup {
  readonly letter: string;
  readonly recipes: Recipe[];
}

/** The list arrives sorted by name, so equal first letters are neighbors. */
export const groupByInitial = (recipes: readonly Recipe[]): LetterGroup[] => {
  const groups: LetterGroup[] = [];
  for (const recipe of recipes) {
    const first = recipe.name.trim().charAt(0).toUpperCase();
    const letter = /^[A-Z]$/.test(first) ? first : OTHER_LETTERS;
    const last = groups.at(-1);
    if (last && last.letter === letter) last.recipes.push(recipe);
    else groups.push({ letter, recipes: [recipe] });
  }
  return groups;
};

const recipeCount = (count: number): string => `${count} ${count === 1 ? "recipe" : "recipes"}`;

const withoutFilters = (state: SearchState): SearchState => ({
  q: state.q,
  cuisineMode: "any",
  cuisines: [],
  topK: state.topK,
});

/** The heading of the list. One included cuisine is common enough to name. */
const browseTitle = (state: SearchState): string => {
  if (activeFilterCount(state) === 0) return "All recipes, A to Z";
  const [onlyCuisine] = state.cuisines;
  return state.cuisineMode === "include" && state.cuisines.length === 1 && onlyCuisine !== undefined
    ? `${cuisineLabel(onlyCuisine)} recipes, A to Z`
    : "Filtered recipes, A to Z";
};

interface FilterChip {
  readonly key: string;
  readonly label: string;
  readonly without: SearchState;
}

const filterChips = (state: SearchState): FilterChip[] => {
  const chips: FilterChip[] = [];
  if (state.cuisineMode !== "any" && state.cuisines.length > 0) {
    const names = state.cuisines.map(cuisineLabel).join(", ");
    chips.push({
      key: "cuisine",
      label: state.cuisineMode === "include" ? `Only ${names}` : `Not ${names}`,
      without: { ...state, cuisineMode: "any", cuisines: [] },
    });
  }
  if (state.maxPrep !== undefined) {
    const { maxPrep, ...without } = state;
    chips.push({ key: "prep", label: `Prep ${formatMinutes(maxPrep)} or less`, without });
  }
  if (state.maxCook !== undefined) {
    const { maxCook, ...without } = state;
    chips.push({ key: "cook", label: `Cook ${formatMinutes(maxCook)} or less`, without });
  }
  if (state.minServings !== undefined) {
    const { minServings, ...without } = state;
    chips.push({ key: "servings", label: `Serves ${minServings} or more`, without });
  }
  return chips;
};

type Apply = (next: SearchState, replace: boolean) => void;

interface SearchResultsProps {
  readonly state: SearchState;
  readonly search: ReturnType<typeof useRecipeSearch>;
  readonly onApply: Apply;
}

const SearchResults = ({ state, search, onApply }: SearchResultsProps) => {
  const results = search.data?.pages.flatMap((page) => page.results) ?? [];
  const best = results[0]?.similarity ?? 0;
  const headingId = useId();
  const nothing = search.isSuccess && results.length === 0;
  const filtered = activeFilterCount(state) > 0;
  const more = search.hasNextPage ? " More are available." : "";

  return (
    <section aria-labelledby={headingId}>
      <h1 id={headingId} className={PAGE_HEADING}>
        {nothing ? `Nothing close to “${state.q}”` : `Closest to “${state.q}”`}
      </h1>
      <p className="mt-1.5 text-ink-faint" role="status">
        {search.isPending && "Searching the catalog by meaning."}
        {search.isSuccess &&
          results.length > 0 &&
          (matchConfidence(best) === "confident"
            ? `${recipeCount(results.length)}, best match first.${more}`
            : `Nothing very close. These are the nearest ${
                results.length === 1 ? "recipe" : recipeCount(results.length)
              }.${more}`)}
        {nothing &&
          (filtered
            ? "No recipe fits both these words and the filters."
            : "No recipe in the catalog is near these words.")}
      </p>

      {search.isPending && (
        <div aria-hidden="true" className="mt-4 divide-y divide-line">
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <RowSkeleton key={index} />
          ))}
        </div>
      )}

      {search.isError && (
        <ErrorPanel
          className="mt-6"
          title="The search did not finish"
          message={describeError(search.error)}
          onRetry={() => void search.refetch()}
        />
      )}

      {/* The heading and the line above say what happened. This part says what to do next. */}
      {nothing && (
        <div className="mt-6 flex flex-col items-start gap-6">
          <div className="flex flex-wrap gap-3">
            {filtered && (
              <Button variant="primary" onClick={() => onApply(withoutFilters(state), true)}>
                Remove the filters
              </Button>
            )}
            <ButtonLink to="/recipes/new" variant={filtered ? "outline" : "primary"}>
              Add this recipe
            </ButtonLink>
            <Button variant="outline" onClick={() => onApply(EMPTY_SEARCH, false)}>
              Browse all recipes
            </Button>
          </div>
          <div>
            <p id={`${headingId}-examples`} className="text-sm font-semibold text-ink">
              Or try one of these
            </p>
            <ul aria-labelledby={`${headingId}-examples`} className="mt-2.5 flex flex-wrap gap-2">
              {EXAMPLE_CRAVINGS.slice(0, EMPTY_STATE_EXAMPLES).map((example) => (
                <li key={example}>
                  <Link
                    to={searchHref({ q: example })}
                    className="flex min-h-9 items-center rounded-full border border-line-strong px-4 text-sm text-ink hover:bg-sunken pointer-coarse:min-h-11"
                  >
                    {example}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {results.length > 0 && (
        <ol className="mt-3 divide-y divide-line">
          {results.map((result) => (
            <li key={result.recipeId}>
              <ResultRow result={result} bestSimilarity={best} headingLevel={2} />
            </li>
          ))}
        </ol>
      )}

      {search.hasNextPage && (
        <div className="mt-8 flex justify-center">
          <Button
            variant="outline"
            busy={search.isFetchingNextPage}
            onClick={() => void search.fetchNextPage()}
          >
            Show more matches
          </Button>
        </div>
      )}
    </section>
  );
};

const LetterSection = ({ letter, recipes }: LetterGroup) => {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-10">
      <div className="flex items-baseline gap-4 border-b border-line pb-2">
        <h2 id={headingId} className="text-subheading">
          {letter}
        </h2>
        <p className="text-sm text-ink-faint">{recipeCount(recipes.length)}</p>
      </div>
      <ul className={cx(TILE_GRID, "mt-5")}>
        {recipes.map((recipe) => (
          <li key={recipe.recipeId}>
            <RecipeTile recipe={recipe} />
          </li>
        ))}
      </ul>
    </section>
  );
};

interface BrowseProps {
  readonly state: SearchState;
  readonly list: ReturnType<typeof useRecipeList>;
  readonly pageSize: number;
  readonly onPageSizeChange: (pageSize: number) => void;
  readonly onApply: Apply;
}

const Browse = ({ state, list, pageSize, onPageSizeChange, onApply }: BrowseProps) => {
  const recipes = list.data?.pages.flatMap((page) => page.items) ?? [];
  const headingId = useId();
  const pageSizeId = useId();
  const filtered = activeFilterCount(state) > 0;
  const lettered = recipes.length >= LETTER_HEADINGS_MIN_RECIPES;
  const sizes = PAGE_SIZE_CHOICES.includes(pageSize as (typeof PAGE_SIZE_CHOICES)[number])
    ? PAGE_SIZE_CHOICES
    : [...PAGE_SIZE_CHOICES, pageSize].sort((a, b) => a - b);
  // With filters, the API can end a page with no fit before the end of the catalog.
  const stillReading = list.isSuccess && recipes.length === 0 && list.hasNextPage;

  return (
    <section aria-labelledby={headingId}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 id={headingId} className={PAGE_HEADING}>
            {browseTitle(state)}
          </h1>
          <p className="mt-1.5 text-ink-faint" role="status">
            {list.isPending && "Loading the catalog."}
            {stillReading && "No recipe fits in the part of the catalog that was read. More of it is left."}
            {list.isSuccess &&
              !stillReading &&
              `${recipeCount(recipes.length)} shown.${list.hasNextPage ? " More are available." : ""}`}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <label htmlFor={pageSizeId} className="whitespace-nowrap text-sm font-semibold text-ink">
            Per page
          </label>
          <select
            id={pageSizeId}
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className={cx(CONTROL_CLASS, "h-10 w-auto pr-8 pointer-coarse:h-11")}
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* The status line above already says that the list is loading. */}
      {list.isPending && (
        <div aria-hidden="true">
          <TileGridSkeleton count={SKELETON_TILES} className={cx(TILE_GRID, "mt-8")} />
        </div>
      )}

      {list.isError && (
        <ErrorPanel
          className="mt-6"
          title="The catalog did not load"
          message={describeError(list.error)}
          onRetry={() => void list.refetch()}
        />
      )}

      {list.isSuccess && recipes.length === 0 && !list.hasNextPage && !filtered && (
        <EmptyState
          className="mt-6"
          title="The catalog is empty"
          body="No one has added a recipe yet. The first one sets the tone."
          action={
            <ButtonLink to="/recipes/new" variant="primary">
              Add the first recipe
            </ButtonLink>
          }
        />
      )}

      {list.isSuccess && recipes.length === 0 && !list.hasNextPage && filtered && (
        <EmptyState
          className="mt-6"
          title="No recipe fits these filters"
          body="Remove one filter with its chip above, or clear them all."
          action={
            <Button variant="primary" onClick={() => onApply(withoutFilters(state), true)}>
              Clear filters
            </Button>
          }
        />
      )}

      {recipes.length > 0 &&
        (lettered ? (
          groupByInitial(recipes).map((group, index) => (
            <LetterSection key={`${group.letter}-${index}`} {...group} />
          ))
        ) : (
          <ul className={cx(TILE_GRID, "mt-8")}>
            {recipes.map((recipe, index) => (
              <li key={recipe.recipeId}>
                <RecipeTile recipe={recipe} eager={index < EAGER_TILES} headingLevel={2} />
              </li>
            ))}
          </ul>
        ))}

      {list.hasNextPage && (
        <div className="mt-10 flex justify-center">
          <Button
            variant="outline"
            busy={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            Show more recipes
          </Button>
        </div>
      )}
    </section>
  );
};

/** What the person gets when the sheet closes: the result of the filters so far. */
const sheetCloseLabel = (pending: boolean, count: number, more: boolean): string => {
  if (pending || (count === 0 && more)) return "Show recipes";
  if (count === 0) return "No recipe fits";
  return `Show ${count}${more ? " or more" : ""} ${count === 1 ? "recipe" : "recipes"}`;
};

export const RecipesPage = () => {
  const [{ search: state, pageSize }, applyUrlState] = useUrlState();
  const [draft, setDraft] = useState(state.q);
  const [sheetOpen, setSheetOpen] = useState(false);
  const filtersBeside = useMediaQuery(FILTERS_BESIDE_RESULTS_QUERY);
  const searching = isSearchable(state);
  const filterCount = activeFilterCount(state);
  usePageTitle(searching ? `“${state.q}”` : filterCount > 0 ? browseTitle(state) : "Recipes");

  // One view owns the screen. The other query stays idle.
  const search = useRecipeSearch(state);
  const list = useRecipeList(pageSize, { filters: toListFilters(state), enabled: !searching });
  const cuisines = useCuisineCounts();
  const cuisineChoices: CuisineChoices = cuisines.isSuccess
    ? { status: "ready", counts: cuisines.data }
    : cuisines.isError
      ? { status: "unavailable" }
      : { status: "loading" };

  // The address can change without a submit: a rail link, or the back button.
  useEffect(() => {
    setDraft(state.q);
  }, [state.q]);

  const apply: Apply = (next, replace) => applyUrlState({ search: next, pageSize }, replace);

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    apply({ ...state, q: draft.trim() }, false);
  };

  const onPageSizeChange = (next: number): void =>
    applyUrlState({ search: state, pageSize: next }, true);

  const shown = searching
    ? (search.data?.pages.flatMap((page) => page.results).length ?? 0)
    : (list.data?.pages.flatMap((page) => page.items).length ?? 0);
  const active = searching ? search : list;

  const filters = (
    <SearchFilters state={state} cuisineChoices={cuisineChoices} onChange={(next) => apply(next, true)} />
  );

  return (
    <div className="pt-2 lg:pt-0">
      <form role="search" onSubmit={onSubmit} className="flex max-w-3xl flex-wrap items-center gap-x-2 gap-y-2">
        <div className="relative min-w-0 flex-1 basis-72">
          <label htmlFor="recipe-search" className="sr-only">
            Describe what you want to cook
          </label>
          <Search
            className="pointer-events-none absolute left-5 top-1/2 size-5 -translate-y-1/2 text-ink-faint"
            aria-hidden="true"
          />
          {/* The button is inside the field, so the form is one row on a phone. */}
          <input
            id="recipe-search"
            type="search"
            name="q"
            value={draft}
            maxLength={QUERY_MAX_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
            autoComplete="off"
            placeholder="Describe what you want to cook"
            className="h-14 w-full rounded-full border border-line-strong bg-surface pl-13 pr-28 text-base text-ink sm:text-lg placeholder:text-ink-faint hover:border-ink-faint"
          />
          <Button type="submit" variant="lamp" className="absolute top-1.5 right-1.5">
            Search
          </Button>
        </div>
        {searching && (
          <Button
            variant="quiet"
            onClick={() => {
              setDraft("");
              apply({ ...state, q: "" }, false);
            }}
          >
            Clear search
          </Button>
        )}
      </form>

      {(!filtersBeside || filterCount > 0) && (
        // One row that scrolls sideways on a phone, so the chips do not push the results down.
        <div className="-mx-4 mt-3 flex items-center gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
          {!filtersBeside && (
            <Button
              variant="outline"
              size="sm"
              aria-haspopup="dialog"
              onClick={() => setSheetOpen(true)}
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              Filters{filterCount > 0 ? ` (${filterCount})` : ""}
            </Button>
          )}
          {filterChips(state).map(({ key, label, without }) => (
            <button
              key={key}
              type="button"
              onClick={() => apply(without, true)}
              // `relative`: the hidden text is positioned. Without a positioned chip it leaves the
              // row that scrolls, and the whole page scrolls sideways on a phone.
              className="relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-leaf-soft pl-3.5 pr-2.5 text-sm font-medium whitespace-nowrap text-ink hover:bg-sunken pointer-coarse:h-11"
            >
              {label}
              <X className="size-4 text-ink-soft" aria-hidden="true" />
              <span className="sr-only">Remove this filter</span>
            </button>
          ))}
        </div>
      )}

      <div className={cx("mt-6 grid gap-x-12 gap-y-8", filtersBeside && "grid-cols-[minmax(0,1fr)_19rem]")}>
        <div className="@container min-w-0">
          {searching ? (
            <SearchResults state={state} search={search} onApply={apply} />
          ) : (
            <Browse
              state={state}
              list={list}
              pageSize={pageSize}
              onPageSizeChange={onPageSizeChange}
              onApply={apply}
            />
          )}
        </div>

        {filtersBeside && (
          <aside aria-labelledby="filters-heading" className="sticky top-24 self-start">
            <div className="rounded-panel border border-line bg-surface p-6">
              <h2 id="filters-heading" className="font-sans text-base font-semibold tracking-normal text-ink">
                Filters
              </h2>
              <div className="mt-5">{filters}</div>
            </div>
          </aside>
        )}
      </div>

      {!filtersBeside && (
        <FilterSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          closeLabel={sheetCloseLabel(active.isPending, shown, active.hasNextPage)}
        >
          {filters}
        </FilterSheet>
      )}
    </div>
  );
};
