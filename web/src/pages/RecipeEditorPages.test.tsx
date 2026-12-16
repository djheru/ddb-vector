import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import { ADA, BEN, createFakeApi, currentLocation, recipeFixture, renderWithApp } from "../test/utils";
import { RecipeEditPage, RecipeNewPage } from "./RecipeEditorPages";

const routes = (
  <Routes>
    <Route path="/recipes/new" element={<RecipeNewPage />} />
    <Route path="/recipes/:recipeId/edit" element={<RecipeEditPage />} />
    <Route path="*" element={<p>Another page</p>} />
  </Routes>
);

const fillNewRecipe = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.type(screen.getByLabelText("Name"), "Chana Masala");
  await user.type(screen.getByLabelText("Cuisine"), "Indian");
  await user.type(screen.getByLabelText("Description"), "Chickpeas in a spiced tomato gravy.");
  await user.type(screen.getByLabelText("Amount of ingredient 1"), "800");
  await user.type(screen.getByLabelText("Unit of ingredient 1"), "g");
  await user.type(screen.getByLabelText("Name of ingredient 1"), "chickpeas");
  await user.type(screen.getByLabelText("Step 1"), "Simmer the chickpeas in the gravy.");
};

describe("add a recipe", () => {
  it("publishes the recipe and opens its page", async () => {
    const api = createFakeApi();
    api.createRecipe.mockResolvedValue({ recipeId: "new-id", message: "Recipe created" });
    api.listRecipes.mockResolvedValue({ items: [] });
    renderWithApp(routes, { api, route: "/recipes/new", user: ADA });
    const user = userEvent.setup();
    await fillNewRecipe(user);

    await user.click(screen.getByRole("button", { name: "Publish recipe" }));

    expect(await screen.findByText("Another page")).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes/new-id");
    expect(screen.getByText("Recipe published")).toBeInTheDocument();
    expect(api.createRecipe).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "Chana Masala", cuisine: "indian", steps: ["Simmer the chickpeas in the gravy."] }),
    );
  });

  it("shows the server's reason and keeps the text when the API rejects the recipe", async () => {
    const api = createFakeApi();
    api.createRecipe.mockRejectedValue(createApiError("validation", 400, "description is too short"));
    renderWithApp(routes, { api, route: "/recipes/new", user: ADA });
    const user = userEvent.setup();
    await fillNewRecipe(user);

    await user.click(screen.getByRole("button", { name: "Publish recipe" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("description is too short");
    expect(currentLocation()).toBe("/recipes/new");
    expect(screen.getByLabelText("Name")).toHaveValue("Chana Masala");
  });

  it("asks for a new sign-in when the session ended while writing", async () => {
    const api = createFakeApi();
    api.createRecipe.mockRejectedValue(createApiError("unauthorized", 401, "Unauthorized"));
    renderWithApp(routes, { api, route: "/recipes/new", user: ADA });
    const user = userEvent.setup();
    await fillNewRecipe(user);

    await user.click(screen.getByRole("button", { name: "Publish recipe" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Your session ended. Sign in again to continue.");
  });
});

describe("edit a recipe", () => {
  const mine = recipeFixture({
    ownerId: ADA.userId,
    ownerName: ADA.name,
    imageKey: "uploads/user-ada/old.jpg",
    imageUrl: "https://cdn.example.test/old.jpg",
  });

  it("sends the whole recipe again, with the change and the stored photo key", async () => {
    const api = createFakeApi();
    api.getRecipe.mockResolvedValue(mine);
    api.updateRecipe.mockResolvedValue({ recipeId: "carbonara", message: "Recipe updated" });
    api.listRecipes.mockResolvedValue({ items: [] });
    renderWithApp(routes, { api, route: "/recipes/carbonara/edit", user: ADA });
    const user = userEvent.setup();

    const name = await screen.findByLabelText("Name");
    expect(name).toHaveValue("Spaghetti Carbonara");
    await user.clear(name);
    await user.type(name, "Carbonara, the Roman way");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(currentLocation()).toBe("/recipes/carbonara"));
    expect(screen.getByText("Changes saved")).toBeInTheDocument();
    expect(api.updateRecipe).toHaveBeenCalledExactlyOnceWith("carbonara", {
      name: "Carbonara, the Roman way",
      cuisine: "italian",
      description: mine.description,
      prepTimeMinutes: 10,
      cookTimeMinutes: 20,
      servings: 4,
      dietary: ["nut-free"],
      ingredients: mine.ingredients,
      steps: mine.steps,
      imageKey: "uploads/user-ada/old.jpg",
    });
  });

  it("refuses a cook who does not own the recipe, before any form is shown", async () => {
    const api = createFakeApi();
    api.getRecipe.mockResolvedValue(mine);
    renderWithApp(routes, { api, route: "/recipes/carbonara/edit", user: BEN });

    expect(await screen.findByRole("heading", { level: 1, name: "Only its cook can edit this recipe" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the recipe" })).toHaveAttribute("href", "/recipes/carbonara");
  });

  it("refuses an edit of a house recipe, which has no owner", async () => {
    const api = createFakeApi();
    api.getRecipe.mockResolvedValue(recipeFixture());
    renderWithApp(routes, { api, route: "/recipes/carbonara/edit", user: ADA });
    expect(await screen.findByRole("heading", { level: 1, name: "Only its cook can edit this recipe" })).toBeInTheDocument();
  });

  it("explains a recipe that no longer exists", async () => {
    const api = createFakeApi();
    api.getRecipe.mockRejectedValue(createApiError("not_found", 404, "Recipe not found"));
    renderWithApp(routes, { api, route: "/recipes/gone/edit", user: ADA });

    expect(await screen.findByRole("heading", { level: 1, name: "This recipe is not in the catalog" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to my recipes" })).toHaveAttribute("href", "/me/recipes");
  });

  it("shows the server's refusal when the update is not allowed", async () => {
    const api = createFakeApi();
    api.getRecipe.mockResolvedValue(mine);
    api.updateRecipe.mockRejectedValue(createApiError("forbidden", 403, "Only the owner can change this recipe"));
    renderWithApp(routes, { api, route: "/recipes/carbonara/edit", user: ADA });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only the owner can change this.");
    expect(currentLocation()).toBe("/recipes/carbonara/edit");
  });
});
