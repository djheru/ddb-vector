import { Link } from "react-router";
import { describeError } from "../api/errors";
import { useShelf } from "../api/queries";
import type { SearchInput } from "../api/types";
import { EMPTY_SEARCH, toSearchParams, toSearchRequest } from "../lib/searchParams";
import type { SearchState } from "../lib/searchParams";
import { Button } from "./Button";
import { TileSkeleton } from "./Feedback";
import { RecipeTile } from "./RecipeTile";

export interface ShelfDefinition {
  readonly id: string;
  readonly title: string;
  /** Shown under the title, so the shelf says how it was filled. */
  readonly note: string;
  readonly search: Pick<SearchState, "q"> & Partial<SearchState>;
}

const SHELF_SIZE = 5;
const TILE_WIDTH = "w-[58%] shrink-0 snap-start sm:w-[31%] lg:w-[22.4%] 2xl:w-[18.6%]";

const toRequest = (search: ShelfDefinition["search"]): SearchInput =>
  toSearchRequest({ ...EMPTY_SEARCH, ...search, topK: SHELF_SIZE });

/** A row of recipes filled by one fixed semantic search. */
export const Shelf = ({ shelf }: { readonly shelf: ShelfDefinition }) => {
  const query = useShelf(toRequest(shelf.search));
  const href = `/recipes?${toSearchParams({ ...EMPTY_SEARCH, ...shelf.search }).toString()}`;
  const headingId = `shelf-${shelf.id}`;

  return (
    <section aria-labelledby={headingId}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id={headingId} className="text-heading">
            {shelf.title}
          </h2>
          <p className="mt-1 text-ink-faint">{shelf.note}</p>
        </div>
        <Link
          to={href}
          className="inline-flex items-center font-semibold text-leaf underline decoration-leaf/40 underline-offset-4 hover:decoration-leaf pointer-coarse:min-h-11"
        >
          Open this search
        </Link>
      </div>

      {query.isPending && (
        <div role="status" aria-label="Loading recipes" className="mt-6 flex gap-5 overflow-hidden">
          {Array.from({ length: SHELF_SIZE }, (_, index) => (
            <div key={index} className={TILE_WIDTH}>
              <TileSkeleton />
            </div>
          ))}
        </div>
      )}

      {query.isError && (
        <div className="mt-6 flex flex-wrap items-center gap-4 rounded-photo border border-line px-5 py-4 text-ink-soft">
          <p className="flex-1">This shelf did not load. {describeError(query.error)}</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      )}

      {query.isSuccess && query.data.results.length === 0 && (
        <p className="mt-6 rounded-photo border border-dashed border-line-strong px-5 py-4 text-ink-soft">
          No recipe fits this shelf yet. Yours could be the first.
        </p>
      )}

      {query.isSuccess && query.data.results.length > 0 && (
        <ul className="-mx-4 mt-6 flex snap-x gap-5 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
          {query.data.results.map((result) => (
            <li key={result.recipeId} className={TILE_WIDTH}>
              <RecipeTile recipe={result} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
