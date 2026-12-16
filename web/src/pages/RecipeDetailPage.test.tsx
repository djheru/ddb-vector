import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import type { Recipe } from "../api/types";
import type { AuthUser } from "../auth/types";
import { ADA, BEN, createFakeApi, currentLocation, recipeFixture, renderWithApp } from "../test/utils";
import type { FakeApi } from "../test/utils";
import { RecipeDetailPage } from "./RecipeDetailPage";

const routes = (
  <Routes>
    <Route path="/recipes/:recipeId" element={<RecipeDetailPage />} />
    <Route path="*" element={<p>Another page</p>} />
  </Routes>
);

const apiFor = (recipe: Recipe): FakeApi => {
  const api = createFakeApi();
  api.getRecipe.mockResolvedValue(recipe);
  api.listComments.mockResolvedValue({ items: [] });
  api.getMyRating.mockResolvedValue({ recipeId: recipe.recipeId });
  return api;
};

const open = (recipe: Recipe, user: AuthUser | null = null) => {
  const api = apiFor(recipe);
  renderWithApp(routes, { api, route: `/recipes/${recipe.recipeId}`, user });
  return { api };
};

const ADAS_RECIPE = recipeFixture({ ownerId: ADA.userId, ownerName: ADA.name });

describe("reading a recipe", () => {
  it("shows the dish, its facts, its ingredients, and its numbered steps", async () => {
    const { api } = open(recipeFixture());

    expect(await screen.findByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(api.getRecipe).toHaveBeenCalledExactlyOnceWith("carbonara");
    expect(screen.getByText(/Classic Roman pasta/)).toBeInTheDocument();

    const facts = screen.getAllByRole("term").map((term) => term.textContent);
    expect(facts).toEqual(["Prep", "Cook", "Serves"]);
    expect(screen.getAllByRole("definition").map((value) => value.textContent)).toEqual(["10 min", "20 min", "4"]);

    expect(screen.getByRole("checkbox", { name: "400 g spaghetti" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "200 g pancetta" })).toBeInTheDocument();
    const method = screen.getByRole("region", { name: "Method" });
    expect(within(method).getAllByRole("listitem").map((step) => step.textContent)).toEqual([
      "1Step 1: Boil the spaghetti until just tender.",
      "2Step 2: Toss with the pancetta and the eggs.",
    ]);
  });

  it("credits a recipe with no owner to the house", async () => {
    open(recipeFixture());
    expect(await screen.findByText(/By Mise kitchen/)).toBeInTheDocument();
  });

  it("credits a cook's recipe to the cook", async () => {
    open(ADAS_RECIPE);
    expect(await screen.findByText(/By Ada Okafor/)).toBeInTheDocument();
  });

  it("leaves out a time that the recipe does not have, and never shows it as zero", async () => {
    const { prepTimeMinutes: _prep, servings: _servings, ...partial } = recipeFixture();
    open(partial);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(["Cook"]);
    expect(screen.queryByText("0 min")).not.toBeInTheDocument();
  });

  it("says that a cover photo is not a photo of the dish", async () => {
    open(recipeFixture());
    expect(await screen.findByText(/The photo is a cover for Italian recipes\./)).toBeInTheDocument();
  });

  it("describes the cook's own photo and adds no cover note", async () => {
    open(recipeFixture({ imageUrl: "https://cdn.example.test/carbonara.jpg" }));
    expect(await screen.findByRole("img", { name: "Photo of Spaghetti Carbonara" })).toHaveAttribute(
      "src",
      "https://cdn.example.test/carbonara.jpg",
    );
    expect(screen.queryByText(/The photo is a cover/)).not.toBeInTheDocument();
  });

  it("counts the ingredients that are set out", async () => {
    open(recipeFixture());
    await userEvent.click(await screen.findByRole("checkbox", { name: "400 g spaghetti" }));
    expect(screen.getByText("1 of 2 set out")).toBeInTheDocument();
  });

  it("links the cuisine to a search for it", async () => {
    open(recipeFixture());
    expect(await screen.findByRole("link", { name: "Italian" })).toHaveAttribute(
      "href",
      "/recipes?q=italian+cooking&cuisines=italian",
    );
  });
});

describe("a recipe that cannot be shown", () => {
  it("explains a missing recipe and offers the catalog", async () => {
    const api = createFakeApi();
    api.getRecipe.mockRejectedValue(createApiError("not_found", 404, "Recipe not found"));
    renderWithApp(routes, { api, route: "/recipes/gone" });

    expect(await screen.findByRole("heading", { name: "This recipe is not in the catalog" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse all recipes" })).toHaveAttribute("href", "/recipes");
  });

  it("offers a retry after a server error", async () => {
    const api = apiFor(recipeFixture());
    api.getRecipe.mockRejectedValueOnce(createApiError("server", 500, "Internal server error"));
    renderWithApp(routes, { api, route: "/recipes/carbonara" });
    expect(await screen.findByRole("heading", { name: "The recipe did not load" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeInTheDocument();
  });
});

describe("owner tools", () => {
  it("are shown to the cook who added the recipe", async () => {
    open(ADAS_RECIPE, ADA);
    expect(await screen.findByRole("link", { name: "Edit recipe" })).toHaveAttribute(
      "href",
      "/recipes/carbonara/edit",
    );
    expect(screen.getByRole("button", { name: "Delete recipe" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add your photo" })).toHaveAttribute("href", "/recipes/carbonara/edit");
  });

  it.each([
    ["another cook", BEN],
    ["a signed-out visitor", null],
  ])("are hidden from %s", async (_who, user) => {
    open(ADAS_RECIPE, user);
    await screen.findByRole("heading", { level: 1 });
    await screen.findByText(/No comments yet/);
    expect(screen.queryByRole("link", { name: "Edit recipe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete recipe" })).not.toBeInTheDocument();
  });

  it("are hidden on a house recipe, which has no owner", async () => {
    open(recipeFixture(), ADA);
    await screen.findByRole("heading", { level: 1 });
    await screen.findByLabelText("Add a comment");
    expect(screen.queryByRole("link", { name: "Edit recipe" })).not.toBeInTheDocument();
  });

  it("delete the recipe after a confirmation, then open the cook's list", async () => {
    const { api } = open(ADAS_RECIPE, ADA);
    api.deleteRecipe.mockResolvedValue({ message: "Recipe deleted" });

    await userEvent.click(await screen.findByRole("button", { name: "Delete recipe" }));
    expect(api.deleteRecipe).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete “Spaghetti Carbonara”?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete recipe" }));

    expect(await screen.findByText("Another page")).toBeInTheDocument();
    expect(api.deleteRecipe).toHaveBeenCalledExactlyOnceWith("carbonara");
    expect(currentLocation()).toBe("/me/recipes");
    expect(screen.getByText("Recipe deleted")).toBeInTheDocument();
  });

  it("keep the recipe when the confirmation is cancelled", async () => {
    const { api } = open(ADAS_RECIPE, ADA);

    await userEvent.click(await screen.findByRole("button", { name: "Delete recipe" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(api.deleteRecipe).not.toHaveBeenCalled();
    expect(currentLocation()).toBe("/recipes/carbonara");
  });

  it("explain a refused delete and stay on the page", async () => {
    const { api } = open(ADAS_RECIPE, ADA);
    api.deleteRecipe.mockRejectedValue(createApiError("forbidden", 403, "Only the owner can change this recipe"));

    await userEvent.click(await screen.findByRole("button", { name: "Delete recipe" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete recipe" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Only the owner can change this.");
    expect(currentLocation()).toBe("/recipes/carbonara");
  });
});

describe("rating from the recipe page", () => {
  it("updates the average in every place from the response, with no second request for the recipe", async () => {
    const { api } = open(recipeFixture(), ADA);
    api.rateRecipe.mockResolvedValue({ recipeId: "carbonara", rating: 5, ratingCount: 1, ratingAverage: 5 });
    api.listRecipes.mockResolvedValue({ items: [] });
    expect(await screen.findAllByText(/No ratings yet/)).toHaveLength(2);

    await userEvent.click(await screen.findByRole("radio", { name: "5 stars" }));

    expect(await screen.findByRole("img", { name: "5.0 out of 5 stars" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/No ratings yet/)).not.toBeInTheDocument());
    expect(screen.getAllByText("5.0").length).toBeGreaterThanOrEqual(2);
    expect(api.getRecipe).toHaveBeenCalledOnce();
  });
});
