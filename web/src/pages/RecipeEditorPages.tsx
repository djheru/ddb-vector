import { useNavigate, useParams } from "react-router";
import { describeError, isApiError } from "../api/errors";
import { useCreateRecipe, useRecipe, useUpdateRecipe } from "../api/queries";
import { useAuth } from "../auth/AuthProvider";
import { ButtonLink } from "../components/Button";
import { EmptyState, ErrorPanel, PageSpinner } from "../components/Feedback";
import { RecipeForm } from "../components/RecipeForm";
import { useToast } from "../components/Toast";
import { emptyRecipeForm, recipeToForm } from "../lib/recipeForm";
import { usePageTitle } from "../lib/usePageTitle";

interface EditorHeaderProps {
  readonly title: string;
  readonly lead: string;
}

const EditorHeader = ({ title, lead }: EditorHeaderProps) => (
  <header className="max-w-3xl pb-9 pt-2 lg:pt-0">
    <h1 className="text-heading">{title}</h1>
    <p className="mt-3 text-lead text-ink-soft">{lead}</p>
  </header>
);

export const RecipeNewPage = () => {
  usePageTitle("Add a recipe");
  const create = useCreateRecipe();
  const navigate = useNavigate();
  const notify = useToast();

  return (
    <div className="max-w-5xl">
      <EditorHeader
        title="Add a recipe"
        lead="Write it the way you would tell a friend. You can change everything later."
      />
      <RecipeForm
        initial={emptyRecipeForm()}
        submitLabel="Publish recipe"
        busy={create.isPending}
        submitError={create.isError ? describeError(create.error) : undefined}
        cancelHref="/recipes"
        onSubmit={(input) =>
          create.mutate(input, {
            onSuccess: ({ recipeId }) => {
              notify("Recipe published");
              navigate(`/recipes/${recipeId}`);
            },
          })
        }
      />
    </div>
  );
};

export const RecipeEditPage = () => {
  const { recipeId = "" } = useParams();
  const { user } = useAuth();
  const query = useRecipe(recipeId);
  const update = useUpdateRecipe(recipeId);
  const navigate = useNavigate();
  const notify = useToast();
  usePageTitle(query.data ? `Edit ${query.data.name}` : "Edit recipe");

  if (query.isPending) return <PageSpinner label="Loading the recipe" />;

  if (query.isError) {
    const missing =
      isApiError(query.error) && (query.error.kind === "not_found" || query.error.kind === "validation");
    return missing ? (
      <EmptyState
        headingLevel={1}
        title="This recipe is not in the catalog"
        body="It may have been deleted. Your other recipes are still in your list."
        action={
          <ButtonLink to="/me/recipes" variant="primary">
            Go to my recipes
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
  if (!user || recipe.ownerId !== user.userId) {
    return (
      <EmptyState
        headingLevel={1}
        title="Only its cook can edit this recipe"
        body="You are signed in with a different account from the one that added it."
        action={
          <ButtonLink to={`/recipes/${recipe.recipeId}`} variant="primary">
            Back to the recipe
          </ButtonLink>
        }
      />
    );
  }

  return (
    <div className="max-w-5xl">
      <EditorHeader
        title="Edit recipe"
        lead={`Changes to “${recipe.name}” replace what is published now. Ratings and comments stay.`}
      />
      <RecipeForm
        // A different recipe must not inherit the last form's field state.
        key={recipe.recipeId}
        initial={recipeToForm(recipe)}
        storedImageUrl={recipe.imageUrl}
        submitLabel="Save changes"
        busy={update.isPending}
        submitError={update.isError ? describeError(update.error) : undefined}
        cancelHref={`/recipes/${recipe.recipeId}`}
        onSubmit={(input) =>
          update.mutate(input, {
            onSuccess: () => {
              notify("Changes saved");
              navigate(`/recipes/${recipe.recipeId}`);
            },
          })
        }
      />
    </div>
  );
};
