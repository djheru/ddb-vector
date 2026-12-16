import { Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router";
import { describeError } from "../api/errors";
import { useRecipeList, useRecipeSearch } from "../api/queries";
import type { Recipe } from "../api/types";
import { Button } from "../components/Button";
import { EmptyState, ErrorPanel, RowSkeleton, TileGridSkeleton } from "../components/Feedback";
import { CONTROL_CLASS } from "../components/Field";
import { RecipeTile } from "../components/RecipeTile";
import { ResultRow } from "../components/ResultRow";
import { SearchFilters } from "../components/SearchFilters";
import { cuisineLabel } from "../lib/cuisines";
import { cx } from "../lib/cx";
import { formatMinutes } from "../lib/format";
import {
  activeFilterCount,
  isSearchable,
  parseSearchState,
  QUERY_MAX_LENGTH,
  toSearchParams,
} from "../lib/searchParams";
import type { SearchState } from "../lib/searchParams";
import { usePageTitle } from "../lib/usePageTitle";

const PAGE_SIZE_PARAM = "pageSize";
const PAGE_SIZE_CHOICES = [12, 24, 48] as const;
const PAGE_SIZE_DEFAULT = 24;
const PAGE_SIZE_MAX = 50;
const SKELETON_ROWS = 4;
const SKELETON_TILES = 8;
const TILE_GRID = "grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";
const EAGER_TILES = 4;
const OTHER_LETTERS = "#";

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
 * The router shows a new address a moment after the click, in a transition. A
 * second filter change in that moment would build on the old address and undo
 * the first one. So the latest choice is held in component state, which React
 * updates before the next click, and the address follows it. When the address
 * changes from outside (a link, the back button), the address wins.
 */
const useUrlState = (): [UrlState, (next: UrlState, replace: boolean) => void] => {
  const [params, setParams] = useSearchParams();
  const address = params.toString();
  const [held, setHeld] = useState(() => ({ address, value: readUrlState(params) }));

  let current = held;
  if (held.address !== address) {
    current = { address, value: readUrlState(params) };
    setHeld(current);
  }

  const apply = (next: UrlState, replace: boolean): void => {
    // `address` stays the last address that was seen, until the new one shows.
    setHeld((previous) => ({ ...previous, value: next }));
    setParams(writeUrlState(next), { replace });
  };

  return [current.value, apply];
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

const SearchResults = ({ state }: { readonly state: SearchState }) => {
  const search = useRecipeSearch(state);
  const results = search.data?.pages.flatMap((page) => page.results) ?? [];
  const best = results[0]?.similarity ?? 0;
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-heading">
        Closest to “{state.q}”
      </h2>
      <p className="mt-1.5 text-ink-faint" role="status">
        {search.isPending && "Searching the catalog by meaning."}
        {search.isSuccess &&
          results.length > 0 &&
          `${results.length} ${results.length === 1 ? "recipe" : "recipes"}, best match first.${
            search.hasNextPage ? " More are available." : ""
          }`}
        {search.isSuccess && results.length === 0 && "No recipe is close enough."}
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

      {search.isSuccess && results.length === 0 && (
        <EmptyState
          className="mt-6"
          title="Nothing matched that craving"
          body={
            activeFilterCount(state) > 0
              ? "The filters may be too narrow. Remove one, or describe the dish in different words."
              : "Describe the dish in different words: an ingredient, a texture, or the weather you want it for."
          }
        />
      )}

      {results.length > 0 && (
        <ol className="mt-3 divide-y divide-line">
          {results.map((result) => (
            <li key={result.recipeId}>
              <ResultRow result={result} bestSimilarity={best} />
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

interface BrowseProps {
  readonly pageSize: number;
  readonly onPageSizeChange: (pageSize: number) => void;
}

const Browse = ({ pageSize, onPageSizeChange }: BrowseProps) => {
  const list = useRecipeList(pageSize);
  const recipes = list.data?.pages.flatMap((page) => page.items) ?? [];
  const groups = groupByInitial(recipes);
  const headingId = useId();
  const pageSizeId = useId();
  const sizes = PAGE_SIZE_CHOICES.includes(pageSize as (typeof PAGE_SIZE_CHOICES)[number])
    ? PAGE_SIZE_CHOICES
    : [...PAGE_SIZE_CHOICES, pageSize].sort((a, b) => a - b);

  return (
    <section aria-labelledby={headingId}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h2 id={headingId} className="text-heading">
            All recipes, A to Z
          </h2>
          <p className="mt-1.5 text-ink-faint" role="status">
            {list.isPending && "Loading the catalog."}
            {list.isSuccess &&
              `${recipes.length} ${recipes.length === 1 ? "recipe" : "recipes"} shown.${
                list.hasNextPage ? " More are available." : ""
              }`}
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
            className={cx(CONTROL_CLASS, "h-10 w-auto pr-8")}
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

      {list.isSuccess && recipes.length === 0 && (
        <EmptyState
          className="mt-6"
          title="The catalog is empty"
          body="No one has added a recipe yet. The first one sets the tone."
        />
      )}

      {/*
        One grid for the whole index. Each first letter opens with a divider
        cell, as the chapter letters of a cookbook index do.
      */}
      {recipes.length > 0 && (
        <ul className={cx(TILE_GRID, "mt-8")}>
          {groups.flatMap(({ letter, recipes: letterRecipes }, groupIndex) => [
            <li
              key={`letter-${letter}-${groupIndex}`}
              aria-hidden="true"
              className="flex aspect-[4/5] flex-col justify-between rounded-photo bg-sunken p-4 sm:p-5"
            >
              <span className="font-display text-[5.5rem] leading-[0.82] text-lamp-deep sm:text-[7rem]">
                {letter}
              </span>
              <span className="text-sm text-ink-soft">
                {letterRecipes.length} {letterRecipes.length === 1 ? "recipe" : "recipes"}
              </span>
            </li>,
            ...letterRecipes.map((recipe, index) => (
              <li key={recipe.recipeId}>
                <RecipeTile recipe={recipe} eager={groupIndex === 0 && index < EAGER_TILES} />
              </li>
            )),
          ])}
        </ul>
      )}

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

export const RecipesPage = () => {
  const [{ search: state, pageSize }, applyUrlState] = useUrlState();
  const [draft, setDraft] = useState(state.q);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searching = isSearchable(state);
  const filterCount = activeFilterCount(state);
  const filtersId = useId();
  usePageTitle(searching ? `“${state.q}”` : "Recipes");

  // The address can change without a submit: a rail link, or the back button.
  useEffect(() => {
    setDraft(state.q);
  }, [state.q]);

  const apply = (next: SearchState, replace: boolean): void =>
    applyUrlState({ search: next, pageSize }, replace);

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    apply({ ...state, q: draft.trim() }, false);
  };

  const onPageSizeChange = (next: number): void =>
    applyUrlState({ search: state, pageSize: next }, true);

  return (
    <div className="pt-2 lg:pt-0">
      <h1 className="text-title lg:text-display">Recipes</h1>

      <form role="search" onSubmit={onSubmit} className="mt-6 flex max-w-4xl flex-wrap gap-3">
        <div className="relative min-w-0 flex-1 basis-72">
          <label htmlFor="recipe-search" className="sr-only">
            Describe what you want to cook
          </label>
          <Search
            className="pointer-events-none absolute left-5 top-1/2 size-5 -translate-y-1/2 text-ink-faint"
            aria-hidden="true"
          />
          <input
            id="recipe-search"
            type="search"
            name="q"
            value={draft}
            maxLength={QUERY_MAX_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
            autoComplete="off"
            placeholder="Describe what you want to cook"
            className="h-14 w-full rounded-full border border-line-strong bg-surface pl-13 pr-5 text-base text-ink sm:text-lg placeholder:text-ink-faint hover:border-ink-faint"
          />
        </div>
        <Button type="submit" variant="lamp" size="lg" className="h-14">
          Search
        </Button>
        {searching && (
          <Button
            variant="quiet"
            size="lg"
            className="h-14"
            onClick={() => {
              setDraft("");
              apply({ ...state, q: "" }, false);
            }}
          >
            Back to A to Z
          </Button>
        )}
      </form>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        {/* A search shows the filters beside the results on a wide screen. */}
        <Button
          variant="outline"
          size="sm"
          className={cx(searching && "lg:hidden")}
          aria-expanded={filtersOpen}
          aria-controls={filtersId}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          Filters{filterCount > 0 ? ` (${filterCount})` : ""}
        </Button>
        {filterChips(state).map(({ key, label, without }) => (
          <button
            key={key}
            type="button"
            onClick={() => apply(without, true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-leaf-soft pl-3.5 pr-2.5 text-sm font-medium text-ink hover:bg-sunken"
          >
            {label}
            <X className="size-4 text-ink-soft" aria-hidden="true" />
            <span className="sr-only">Remove this filter</span>
          </button>
        ))}
      </div>

      <div
        className={cx(
          "mt-8 grid gap-x-12 gap-y-8",
          (searching || filtersOpen) && "lg:grid-cols-[minmax(0,1fr)_19rem]",
        )}
      >
        <aside
          id={filtersId}
          aria-label="Search filters"
          className={cx(
            "lg:sticky lg:top-24 lg:order-2 lg:self-start",
            searching && "lg:block",
            filtersOpen ? "block" : "hidden",
          )}
        >
          <div className="rounded-panel border border-line bg-surface p-6">
            <h2 className="font-sans text-base font-semibold tracking-normal text-ink">
              Narrow the search
            </h2>
            {!searching && (
              <p className="mt-1.5 text-sm text-ink-faint">
                Filters narrow a search. Describe a dish in the search box, and they take effect.
              </p>
            )}
            <SearchFilters
              state={state}
              onChange={(next) => apply(next, true)}
              className="mt-5"
            />
          </div>
        </aside>

        <div className="min-w-0 lg:order-1">
          {searching ? (
            <SearchResults state={state} />
          ) : (
            <Browse pageSize={pageSize} onPageSizeChange={onPageSizeChange} />
          )}
        </div>
      </div>
    </div>
  );
};
