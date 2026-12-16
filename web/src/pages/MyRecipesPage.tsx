import { Pencil, Plus } from "lucide-react";
import { Link } from "react-router";
import { describeError } from "../api/errors";
import { useMyRecipes } from "../api/queries";
import { useAuth } from "../auth/AuthProvider";
import { Button, ButtonLink } from "../components/Button";
import { EmptyState, ErrorPanel, TileGridSkeleton } from "../components/Feedback";
import { RecipeTile } from "../components/RecipeTile";
import { usePageTitle } from "../lib/usePageTitle";

const TILE_GRID = "grid grid-cols-2 gap-x-5 gap-y-9 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";
const SKELETON_TILES = 4;
/** Tiles in the first row load at once; the rest load when they come near. */
const EAGER_TILES = 4;

export const MyRecipesPage = () => {
  usePageTitle("My recipes");
  const { user } = useAuth();
  const mine = useMyRecipes();
  const recipes = mine.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="pt-2 lg:pt-0">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="text-heading">My recipes</h1>
          <p className="mt-2 text-lead text-ink-soft">
            {user ? `Everything ${user.name} has added, newest first.` : "Everything you have added."}
          </p>
        </div>
        <ButtonLink to="/recipes/new" variant="lamp">
          <Plus className="size-4" aria-hidden="true" />
          Add a recipe
        </ButtonLink>
      </header>

      {mine.isPending && <TileGridSkeleton count={SKELETON_TILES} className={`${TILE_GRID} mt-10`} />}

      {mine.isError && (
        <ErrorPanel
          className="mt-8"
          title="Your recipes did not load"
          message={describeError(mine.error)}
          onRetry={() => void mine.refetch()}
        />
      )}

      {mine.isSuccess && recipes.length === 0 && (
        <EmptyState
          className="mt-8"
          title="You have not added a recipe yet"
          body="Start with the dish you cook without looking anything up. It takes about five minutes to write down."
          action={
            <ButtonLink to="/recipes/new" variant="primary">
              Add your first recipe
            </ButtonLink>
          }
        />
      )}

      {recipes.length > 0 && (
        <ul className={`${TILE_GRID} mt-10`}>
          {recipes.map((recipe, index) => (
            <li key={recipe.recipeId}>
              <RecipeTile recipe={recipe} eager={index < EAGER_TILES} headingLevel={2} />
              <Link
                to={`/recipes/${recipe.recipeId}/edit`}
                aria-label={`Edit ${recipe.name}`}
                className="mt-1.5 inline-flex items-center gap-1.5 px-1 text-sm font-semibold text-leaf underline-offset-4 hover:underline pointer-coarse:min-h-11"
              >
                <Pencil className="size-3.5" aria-hidden="true" />
                Edit
              </Link>
            </li>
          ))}
        </ul>
      )}

      {mine.hasNextPage && (
        <div className="mt-10 flex justify-center">
          <Button
            variant="outline"
            busy={mine.isFetchingNextPage}
            onClick={() => void mine.fetchNextPage()}
          >
            Show more recipes
          </Button>
        </div>
      )}
    </div>
  );
};
