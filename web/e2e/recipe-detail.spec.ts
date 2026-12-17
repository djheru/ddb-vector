import { installMockApi } from "./support/mockApi";
import { OTHER_USER, OWNED_RECIPE_ID, ownedRecipe, seedRecipes } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

const CARBONARA = "/recipes/spaghetti-carbonara";
const OWNED = `/recipes/${OWNED_RECIPE_ID}`;

test.describe("a house recipe, for a visitor", () => {
  test("shows the dish, its facts, the ingredients, and the numbered method", async ({ page, api }) => {
    await page.goto(CARBONARA);

    await expect(page.getByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeVisible();
    await expect(page).toHaveTitle(/Spaghetti Carbonara/);
    await expect(page.getByText("By Previa kitchen")).toBeVisible();
    await expect(page.getByRole("term")).toHaveText(["Prep", "Cook", "Serves"]);
    await expect(page.getByRole("definition")).toHaveText(["10 min", "20 min", "4"]);

    const ingredients = page.getByRole("region", { name: "Ingredients" });
    await expect(ingredients.getByRole("checkbox")).toHaveCount(4);
    const method = page.getByRole("region", { name: "Method" });
    await expect(method.getByRole("listitem")).toHaveCount(4);
    await expect(method.getByRole("listitem").first()).toContainText("Boil the spaghetti in well-salted water");
    await expect(method.getByRole("listitem").last()).toContainText("Off the heat, toss the pasta");

    expect(api.lastRequest("GET", "/recipes/spaghetti-carbonara")?.authorization).toBeNull();
  });

  test("shows a cover of colour and type, not a stock photo, and says that no one has rated the dish", async ({
    page,
    api: _api,
  }) => {
    await page.goto(CARBONARA);
    const hero = page.getByRole("article").locator("header");

    await expect(hero.locator("[data-cover]")).toHaveText("S");
    await expect(hero.locator("img")).toHaveCount(0);
    // No photo is on the page, so no line has to explain one.
    await expect(page.getByRole("main").getByText(/photo/i)).toHaveCount(0);
    await expect(page.getByText("No ratings yet. The first one sets the average.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Add your photo" })).toBeHidden();
  });

  test("ticks off ingredients as they are set out, and keeps the ticks after a reload", async ({ page, api: _api }) => {
    await page.goto(CARBONARA);
    const ingredients = page.getByRole("region", { name: "Ingredients" });

    await ingredients.getByText("spaghetti", { exact: false }).first().click();
    await ingredients.getByRole("checkbox").nth(2).check();

    await expect(ingredients.getByText("2 of 4 set out")).toBeVisible();
    await expect(page).toHaveURL(`${CARBONARA}?have=0.2`);

    await page.reload();

    await expect(ingredients.getByRole("checkbox").nth(0)).toBeChecked();
    await expect(ingredients.getByRole("checkbox").nth(1)).not.toBeChecked();
    await expect(ingredients.getByRole("checkbox").nth(2)).toBeChecked();

    await ingredients.getByRole("button", { name: "Clear ticks" }).click();
    await expect(page).toHaveURL(CARBONARA);
    await expect(ingredients.getByText("0 of 4 set out")).toBeVisible();
  });

  test("does not put a tick in the history: Back leaves the recipe", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await page.getByRole("link", { name: /Spaghetti Carbonara/ }).click();
    const ingredients = page.getByRole("region", { name: "Ingredients" });
    await ingredients.getByRole("checkbox").nth(0).check();
    await ingredients.getByRole("checkbox").nth(1).check();
    await expect(page).toHaveURL(`${CARBONARA}?have=0.1`);

    await page.goBack();

    await expect(page).toHaveURL("/recipes");
  });

  test("has no owner tools, and asks for a sign-in to rate or comment", async ({ page, api: _api }) => {
    await page.goto(CARBONARA);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await expect(page.getByRole("link", { name: "Edit recipe" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Delete recipe" })).toBeHidden();
    await expect(page.getByText("to rate this recipe.")).toBeVisible();
    await expect(page.getByText("to tell other cooks how it went.")).toBeVisible();
    await expect(page.getByLabel("Add a comment")).toBeHidden();
  });

  test("lists the comments, newest first", async ({ page, api: _api }) => {
    await page.goto(CARBONARA);
    const comments = page.getByRole("region", { name: "Comments" }).getByRole("article");

    await expect(comments).toHaveCount(2);
    await expect(comments.nth(0)).toContainText("Ben Ruiz");
    await expect(comments.nth(0)).toContainText("Take the pan fully off the heat");
    await expect(comments.nth(1)).toContainText("Ada Okafor");
  });

  test("opens the A to Z list of the cuisine from its tag", async ({ page, api: _api }) => {
    await page.goto(CARBONARA);
    await page.getByRole("list", { name: "Cuisine and dietary tags" }).getByRole("link", { name: "Italian" }).click();

    await expect(page).toHaveURL("/recipes?cuisines=italian");
    await expect(page.getByRole("heading", { level: 1, name: "Italian recipes, A to Z" })).toBeVisible();
  });

  test("explains a recipe that does not exist", async ({ page, api: _api }) => {
    await page.goto("/recipes/not-a-recipe");

    await expect(page.getByRole("heading", { name: "This recipe is not in the catalog" })).toBeVisible();
    await page.getByRole("link", { name: "Browse all recipes" }).click();
    await expect(page).toHaveURL("/recipes");
  });
});

test.describe("a cook's own recipe", () => {
  test.beforeEach(async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
  });

  test("shows the cook's photo, name, and rating to everyone", async ({ page }) => {
    await page.goto(OWNED);

    await expect(page.getByRole("img", { name: "Photo of Smoky Jollof Rice" })).toBeVisible();
    await expect(page.getByText("By Ada Okafor")).toBeVisible();
    await expect(page.getByRole("region", { name: "Rating" }).getByRole("img", { name: "4.7 out of 5 stars" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Rating" }).getByText("3 ratings")).toBeVisible();
    await expect(page.getByRole("article").locator("header [data-cover]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Edit recipe" })).toBeHidden();
  });

  test("gives the edit and delete tools to its cook only", async ({ page }) => {
    await signInAs(page);
    await page.goto(OWNED);

    await expect(page.getByRole("link", { name: "Edit recipe" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete recipe" })).toBeVisible();

    await page.goto(CARBONARA);
    await expect(page.getByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeVisible();
    await expect(page.getByLabel("Add a comment")).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit recipe" })).toBeHidden();
  });

  test("hides the tools from another signed-in cook", async ({ page }) => {
    await signInAs(page, OTHER_USER);
    await page.goto(OWNED);

    await expect(page.getByLabel("Add a comment")).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit recipe" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Delete recipe" })).toBeHidden();
  });

  test("refuses the edit page to another cook", async ({ page }) => {
    await signInAs(page, OTHER_USER);
    await page.goto(`${OWNED}/edit`);

    await expect(page.getByRole("heading", { name: "Only its cook can edit this recipe" })).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toBeHidden();
  });
});

test.describe("changing a recipe", () => {
  test("saves an edit as a full replacement that keeps the photo", async ({ page }) => {
    const api = await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto(OWNED);

    await page.getByRole("link", { name: "Edit recipe" }).click();
    await expect(page).toHaveURL(`${OWNED}/edit`);
    const name = page.getByLabel("Name", { exact: true });
    await expect(name).toHaveValue("Smoky Jollof Rice");
    await expect(page.getByRole("img", { name: "The photo for this recipe" })).toBeVisible();
    await name.fill("Party Jollof Rice");
    await page.getByRole("spinbutton", { name: "Servings" }).fill("8");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(OWNED);
    await expect(page.getByRole("heading", { level: 1, name: "Party Jollof Rice" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Changes saved" })).toBeVisible();

    const put = api.lastRequest("PUT", OWNED);
    expect(put?.authorization).toBe("mock-id-token.user-ada");
    const original = ownedRecipe();
    expect(put?.body).toEqual({
      name: "Party Jollof Rice",
      cuisine: "nigerian",
      description: original.description,
      prepTimeMinutes: 20,
      cookTimeMinutes: 50,
      servings: 8,
      dietary: ["vegan"],
      ingredients: original.ingredients,
      steps: original.steps,
      imageKey: "uploads/user-ada/jollof.jpg",
    });
  });

  test("removes the photo when the cook takes it off", async ({ page }) => {
    const api = await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto(`${OWNED}/edit`);

    await page.getByRole("button", { name: "Remove photo" }).click();
    await expect(page.getByText("Add a photo")).toBeVisible();
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(OWNED);
    // The update replaces the whole recipe. No `imageKey` means no photo.
    expect(api.lastRequest("PUT", OWNED)?.body).not.toHaveProperty("imageKey");
    await expect(page.getByRole("article").locator("header [data-cover]")).toHaveText("S");
    await expect(page.getByText("This recipe has no photo yet.", { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: "Add your photo" })).toBeVisible();
  });

  test("deletes a recipe after a confirmation", async ({ page }) => {
    const api = await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto(OWNED);

    await page.getByRole("button", { name: "Delete recipe" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete “Smoky Jollof Rice”?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    expect(api.lastRequest("DELETE", OWNED)).toBeUndefined();

    await page.getByRole("button", { name: "Delete recipe" }).click();
    await dialog.getByRole("button", { name: "Delete recipe" }).click();

    await expect(page).toHaveURL("/me/recipes");
    await expect(page.getByRole("status").filter({ hasText: "Recipe deleted" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "You have not added a recipe yet" })).toBeVisible();
    expect(api.lastRequest("DELETE", OWNED)?.authorization).toBe("mock-id-token.user-ada");
    expect(api.recipes.map((recipe) => recipe.recipeId)).not.toContain(OWNED_RECIPE_ID);
  });
});
