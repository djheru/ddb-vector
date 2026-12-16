import { Link } from "react-router";
import { describeError } from "../api/errors";
import { useRecipeList } from "../api/queries";
import { ButtonLink } from "../components/Button";
import { CravingSearch } from "../components/CravingSearch";
import { TextSkeleton } from "../components/Feedback";
import { Shelf } from "../components/Shelf";
import type { ShelfDefinition } from "../components/Shelf";
import { cuisineLabel } from "../lib/cuisines";
import { searchHref } from "../lib/searchParams";
import { usePageTitle } from "../lib/usePageTitle";

const TABLE_FOR_FOUR = 4;
const INDEX_TEASER_SIZE = 10;

const SHELVES: readonly ShelfDefinition[] = [
  {
    id: "weeknight",
    title: "Weeknight dinners for four",
    note: "A search for “an easy weeknight dinner”, for 4 servings or more.",
    search: { q: "an easy weeknight dinner", minServings: TABLE_FOR_FOUR },
  },
  {
    id: "cold-night",
    title: "Bowls for a cold night",
    note: "A search for “a warming stew, curry, or soup”.",
    search: { q: "a warming stew, curry, or soup" },
  },
];

const FEATURED_CUISINES = [
  "italian",
  "mexican",
  "indian",
  "japanese",
  "thai",
  "french",
  "greek",
  "korean",
] as const;

const CuisineStrip = () => (
  <section aria-labelledby="by-cuisine">
    <h2 id="by-cuisine" className="text-heading">
      Cook by kitchen
    </h2>
    <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
      {FEATURED_CUISINES.map((cuisine) => (
        <li key={cuisine}>
          <Link
            to={searchHref({
              q: `${cuisine} cooking`,
              cuisineMode: "include",
              cuisines: [cuisine],
            })}
            className="group relative block aspect-[4/3] overflow-hidden rounded-photo bg-rail xl:aspect-[3/4]"
          >
            <img
              src={`/images/cuisine-${cuisine}.jpg`}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
            />
            <span aria-hidden="true" className="photo-scrim absolute inset-0" />
            <span className="absolute inset-x-0 bottom-0 p-3.5 font-display text-xl text-rail-text">
              {cuisineLabel(cuisine)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  </section>
);

/** The start of the A to Z list, set as an index, not as more photos. */
const IndexTeaser = () => {
  const list = useRecipeList(INDEX_TEASER_SIZE);
  const recipes = list.data?.pages[0]?.items ?? [];

  return (
    <section aria-labelledby="index-teaser" className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div>
        <h2 id="index-teaser" className="text-heading">
          The whole catalog, A to Z
        </h2>
        <p className="mt-3 max-w-[40ch] text-ink-soft">
          Every recipe that cooks have added, in order. Browse it like the index of a cookbook.
        </p>
        <ButtonLink to="/recipes" variant="primary" className="mt-6">
          Browse all recipes
        </ButtonLink>
      </div>

      <div>
        {list.isPending && <TextSkeleton lines={6} />}
        {list.isError && (
          <p className="text-ink-soft">The index did not load. {describeError(list.error)}</p>
        )}
        {list.isSuccess && recipes.length === 0 && (
          <p className="text-ink-soft">The catalog is empty. Add the first recipe.</p>
        )}
        {recipes.length > 0 && (
          <ul className="grid gap-x-10 sm:grid-cols-2">
            {recipes.map((recipe) => (
              <li key={recipe.recipeId} className="border-b border-line">
                <Link
                  to={`/recipes/${recipe.recipeId}`}
                  className="group flex items-baseline justify-between gap-4 py-3"
                >
                  <span className="font-display text-xl text-ink decoration-lamp decoration-2 underline-offset-4 group-hover:underline">
                    {recipe.name}
                  </span>
                  <span className="shrink-0 text-sm text-ink-faint">
                    {cuisineLabel(recipe.cuisine)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

const ContributeBand = () => (
  <section
    aria-labelledby="contribute"
    className="on-dark relative isolate overflow-hidden rounded-panel bg-rail text-rail-text"
  >
    <img
      src="/images/pantry.jpg"
      alt=""
      loading="lazy"
      decoding="async"
      className="absolute inset-0 -z-20 size-full object-cover"
    />
    <span aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-r from-[#0a1813]/92 via-[#0a1813]/70 to-[#0a1813]/25" />
    <div className="max-w-2xl px-6 py-12 sm:px-10 sm:py-14 lg:px-14">
      <h2 id="contribute" className="text-heading sm:text-title">
        The dish people ask you for belongs here.
      </h2>
      <p className="mt-4 max-w-[50ch] text-lead text-rail-text/85">
        Write it down once, with a photo. Other cooks can find it by describing what they feel like
        eating, then rate it and tell you how it went.
      </p>
      <ButtonLink to="/recipes/new" variant="lamp" size="lg" className="mt-7">
        Add a recipe
      </ButtonLink>
    </div>
  </section>
);

export const HomePage = () => {
  usePageTitle(null);
  const [firstShelf, ...otherShelves] = SHELVES;
  return (
    <div className="flex flex-col gap-16 lg:gap-20">
      <CravingSearch />
      {firstShelf && <Shelf shelf={firstShelf} />}
      <CuisineStrip />
      {otherShelves.map((shelf) => (
        <Shelf key={shelf.id} shelf={shelf} />
      ))}
      <IndexTeaser />
      <ContributeBand />
    </div>
  );
};
