import { installMockApi } from "./support/mockApi";
import { OTHER_USER, OWNED_RECIPE_ID, ownedRecipe, seedRecipes } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

const OLDER_RECIPE = {
  ...ownedRecipe(),
  recipeId: "egusi-soup",
  name: "Egusi Soup",
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
} as const;

test.describe("my recipes", () => {
  test("lists only the cook's recipes, newest first", async ({ page }) => {
    const api = await installMockApi(page, { recipes: [...seedRecipes(), OLDER_RECIPE, ownedRecipe()] });
    await signInAs(page);
    await page.goto("/me/recipes");

    await expect(page.getByRole("heading", { level: 1, name: "My recipes" })).toBeVisible();
    await expect(page.getByText("Everything Ada Okafor has added, newest first.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveText(["Smoky Jollof Rice", "Egusi Soup"]);
    expect(api.lastRequest("GET", "/me/recipes")).toMatchObject({
      authorization: "mock-id-token.user-ada",
      search: "?pageSize=24",
    });
  });

  test("opens the editor from the list, filled with the recipe", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto("/me/recipes");

    await page.getByRole("link", { name: "Edit Smoky Jollof Rice" }).click();

    await expect(page).toHaveURL(`/recipes/${OWNED_RECIPE_ID}/edit`);
    await expect(page.getByRole("heading", { level: 1, name: "Edit recipe" })).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Smoky Jollof Rice");
    await expect(page.getByLabel("Name of ingredient 4")).toHaveValue("plum tomatoes");
    await expect(page.getByLabel("Step 3", { exact: true })).toHaveValue(
      "Add the rice and the stock, cover tightly, and steam on low heat.",
    );
  });

  test("opens a recipe from its tile", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto("/me/recipes");

    await page.getByRole("link", { name: /Smoky Jollof Rice/ }).first().click();

    await expect(page).toHaveURL(`/recipes/${OWNED_RECIPE_ID}`);
  });

  test("invites the first recipe when the cook has none", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page, OTHER_USER);
    await page.goto("/me/recipes");

    await expect(page.getByRole("heading", { name: "You have not added a recipe yet" })).toBeVisible();
    await page.getByRole("link", { name: "Add your first recipe" }).click();
    await expect(page).toHaveURL("/recipes/new");
  });

  test("is reachable from the main navigation", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto("/");

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My recipes" }).click();

    await expect(page).toHaveURL("/me/recipes");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My recipes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
