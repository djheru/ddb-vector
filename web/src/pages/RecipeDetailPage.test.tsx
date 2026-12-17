import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import type { Recipe } from "../api/types";
import type { AuthUser } from "../auth/types";
import { ADA, BEN, createFakeApi, currentLocation, recipeFixture, renderWithApp } from "../test/utils";
import type { FakeApi } from "../test/utils";
import { installWakeLock, removeWakeLock } from "../test/wakeLock";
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

const open = (recipe: Recipe, user: AuthUser | null = null, search = "") => {
  const api = apiFor(recipe);
  renderWithApp(routes, { api, route: `/recipes/${recipe.recipeId}${search}`, user });
  return { api };
};

afterEach(() => {
  removeWakeLock();
});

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
    expect(await screen.findByText(/By Previa kitchen/)).toBeInTheDocument();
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

  it("says nothing about the photo when the recipe has none: the cover does not look like a photo", async () => {
    open(recipeFixture());
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("img", { name: /Photo of/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/photo/i)).not.toBeInTheDocument();
  });

  it("asks the owner for a photo when the recipe has none", async () => {
    open(ADAS_RECIPE, ADA);
    expect(await screen.findByText(/This recipe has no photo yet\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add your photo" })).toHaveAttribute("href", "/recipes/carbonara/edit");
  });

  it("describes the cook's own photo and asks the owner for nothing", async () => {
    open(recipeFixture({ ...ADAS_RECIPE, imageUrl: "https://cdn.example.test/carbonara.jpg" }), ADA);
    expect(await screen.findByRole("img", { name: "Photo of Spaghetti Carbonara" })).toHaveAttribute(
      "src",
      "https://cdn.example.test/carbonara.jpg",
    );
    expect(screen.queryByRole("link", { name: "Add your photo" })).not.toBeInTheDocument();
  });

  it("counts the ingredients that are set out", async () => {
    open(recipeFixture());
    await userEvent.click(await screen.findByRole("checkbox", { name: "400 g spaghetti" }));
    expect(screen.getByText("1 of 2 set out")).toBeInTheDocument();
  });

  it("links the cuisine to the A to Z list of that cuisine", async () => {
    open(recipeFixture());
    expect(await screen.findByRole("link", { name: "Italian" })).toHaveAttribute("href", "/recipes?cuisines=italian");
  });
});

describe("the ingredient ticks", () => {
  it("go into the address, so a reload keeps them", async () => {
    open(recipeFixture());
    await userEvent.click(await screen.findByRole("checkbox", { name: "200 g pancetta" }));
    expect(currentLocation()).toBe("/recipes/carbonara?have=1");
    expect(screen.getByRole("checkbox", { name: "200 g pancetta" })).toBeChecked();
  });

  it("come from the address when the page opens", async () => {
    open(recipeFixture(), null, "?have=0.1");
    expect(await screen.findByRole("checkbox", { name: "400 g spaghetti" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "200 g pancetta" })).toBeChecked();
    expect(screen.getByText("2 of 2 set out")).toBeInTheDocument();
  });

  it("leave the address when a tick is removed", async () => {
    open(recipeFixture(), null, "?have=0.1");
    await userEvent.click(await screen.findByRole("checkbox", { name: "400 g spaghetti" }));
    expect(currentLocation()).toBe("/recipes/carbonara?have=1");
  });

  it("are all removed by Clear ticks", async () => {
    open(recipeFixture(), null, "?have=0.1");
    await userEvent.click(await screen.findByRole("button", { name: "Clear ticks" }));
    expect(currentLocation()).toBe("/recipes/carbonara");
    expect(screen.getByText("0 of 2 set out")).toBeInTheDocument();
  });

  it("ignore an ingredient that the recipe does not have", async () => {
    open(recipeFixture(), null, "?have=7");
    expect(await screen.findByText("0 of 2 set out")).toBeInTheDocument();
  });
});

describe("cook mode", () => {
  it("opens from the one amber action of the page, and keeps the ticks", async () => {
    open(recipeFixture(), null, "?have=0");
    const start = await screen.findByRole("link", { name: "Start cooking" });
    expect(start).toHaveAttribute("href", "/recipes/carbonara?cook=1&have=0");

    await userEvent.click(start);

    expect(currentLocation()).toBe("/recipes/carbonara?cook=1&have=0");
    expect(screen.getByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(screen.getByText("Cook mode")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "400 g spaghetti" })).toBeChecked();
    expect(screen.queryByRole("link", { name: "Start cooking" })).not.toBeInTheDocument();
  });

  it("moves the focus to the recipe name, because the action that had it is gone", async () => {
    open(recipeFixture());
    await userEvent.click(await screen.findByRole("link", { name: "Start cooking" }));
    expect(screen.getByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toHaveFocus();
  });

  it("shows the ingredients, the method, and the times, and nothing that is not for cooking", async () => {
    const { api } = open(ADAS_RECIPE, ADA, "?cook=1");

    expect(await screen.findByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeInTheDocument();
    expect(screen.getByText("Prep 10 min, cook 20 min, serves 4.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Ingredients" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Method" })).getAllByRole("listitem")).toHaveLength(2);

    expect(screen.queryByRole("heading", { name: /comments/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "5 stars" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit recipe" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Classic Roman pasta/)).not.toBeInTheDocument();
    expect(api.listComments).not.toHaveBeenCalled();
    expect(api.getMyRating).not.toHaveBeenCalled();
  });

  it("leaves a time out of the line when the recipe does not have it", async () => {
    const { prepTimeMinutes: _prep, servings: _servings, ...partial } = recipeFixture();
    open(partial, null, "?cook=1");
    expect(await screen.findByText("Cook 20 min.")).toBeInTheDocument();
  });

  it("keeps a tick that is made in cook mode after a return to the full recipe", async () => {
    open(recipeFixture(), null, "?cook=1");
    await userEvent.click(await screen.findByRole("checkbox", { name: "200 g pancetta" }));
    expect(currentLocation()).toBe("/recipes/carbonara?cook=1&have=1");

    const leave = screen.getByRole("link", { name: "Leave cook mode" });
    expect(leave).toHaveAttribute("href", "/recipes/carbonara?have=1");
    await userEvent.click(leave);

    expect(currentLocation()).toBe("/recipes/carbonara?have=1");
    expect(await screen.findByRole("link", { name: "Start cooking" })).toHaveFocus();
    expect(screen.getByRole("checkbox", { name: "200 g pancetta" })).toBeChecked();
    expect(screen.getByText(/Classic Roman pasta/)).toBeInTheDocument();
  });

  it("keeps the screen on, and says so", async () => {
    const wakeLock = installWakeLock();
    open(recipeFixture(), null, "?cook=1");
    expect(await screen.findByText("The screen stays on.")).toBeInTheDocument();
    expect(wakeLock.request).toHaveBeenCalledExactlyOnceWith("screen");
  });

  it("lets the screen turn off again after cook mode", async () => {
    const wakeLock = installWakeLock();
    open(recipeFixture(), null, "?cook=1");
    await screen.findByText("The screen stays on.");

    await userEvent.click(screen.getByRole("link", { name: "Leave cook mode" }));

    await waitFor(() => expect(wakeLock.sentinels[0]?.released).toBe(true));
    expect(wakeLock.request).toHaveBeenCalledOnce();
  });

  it("asks for no wake lock on the full recipe", async () => {
    const wakeLock = installWakeLock();
    open(recipeFixture());
    await screen.findByRole("link", { name: "Start cooking" });
    expect(wakeLock.request).not.toHaveBeenCalled();
  });

  it("says so when the browser cannot keep the screen on", async () => {
    open(recipeFixture(), null, "?cook=1");
    expect(await screen.findByText("This browser cannot keep the screen on.")).toBeInTheDocument();
  });

  it("says the same when the browser refuses", async () => {
    const wakeLock = installWakeLock();
    wakeLock.request.mockRejectedValue(new DOMException("Not allowed", "NotAllowedError"));
    open(recipeFixture(), null, "?cook=1");
    expect(await screen.findByText("This browser cannot keep the screen on.")).toBeInTheDocument();
  });
});

describe("a recipe that cannot be shown", () => {
  it("explains a missing recipe and offers the catalog", async () => {
    const api = createFakeApi();
    api.getRecipe.mockRejectedValue(createApiError("not_found", 404, "Recipe not found"));
    renderWithApp(routes, { api, route: "/recipes/gone" });

    expect(await screen.findByRole("heading", { level: 1, name: "This recipe is not in the catalog" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse all recipes" })).toHaveAttribute("href", "/recipes");
  });

  it("offers a retry after a server error", async () => {
    const api = apiFor(recipeFixture());
    api.getRecipe.mockRejectedValueOnce(createApiError("server", 500, "Internal server error"));
    renderWithApp(routes, { api, route: "/recipes/carbonara" });
    expect(await screen.findByRole("heading", { level: 1, name: "The recipe did not load" })).toBeInTheDocument();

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
