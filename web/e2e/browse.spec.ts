import type { Page } from "@playwright/test";
import { installMockApi } from "./support/mockApi";
import { ownedRecipe } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

const SEED_NAMES_A_TO_Z = [
  "Black Bean Enchiladas",
  "Butter Chicken",
  "Chana Masala",
  "Chicken Teriyaki Bowl",
  "Chicken Tinga Tacos",
  "Greek Salad",
  "Margherita Pizza",
  "Mushroom Risotto",
  "Ratatouille",
  "Spaghetti Carbonara",
  "Spicy Chicken Stew",
  "Vegetable Miso Ramen",
] as const;
const SMALL_PAGE = "12";
/** A failed read is tried again before the page shows the error. */
const AFTER_RETRIES_MS = 20_000;

const filters = (page: Page) => page.getByRole("complementary", { name: "Filters" });
/** The names on the tiles of the A to Z list with this title. */
const tileNames = (page: Page, title: string) =>
  page.getByRole("region", { name: title }).getByRole("heading", { level: 2 });
const listQuery = (search: string | undefined): Record<string, string> =>
  Object.fromEntries(new URLSearchParams(search ?? ""));

test.describe("home", () => {
  test("shows the craving form, two filled shelves, and the start of the index", async ({ page, api }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1 })).toContainText("Tonight I’m craving");
    const weeknight = page.getByRole("region", { name: "Weeknight dinners for four" });
    await expect(weeknight.getByRole("article").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Bowls for a cold night" }).getByRole("article").first()).toBeVisible();

    const index = page.getByRole("region", { name: "The whole catalog, A to Z" });
    await expect(index.getByRole("listitem").first()).toContainText("Black Bean Enchiladas");

    // The first shelf asks the API for dishes that serve four or more.
    const shelfBodies = api.requests
      .filter((request) => request.method === "POST" && request.path === "/recipes/search")
      .map((request) => request.body);
    expect(shelfBodies).toContainEqual({ query: "an easy weeknight dinner", minServings: 4, topK: 5 });
  });

  test("a shelf opens as a full search", async ({ page, api: _api }) => {
    await page.goto("/");
    await page
      .getByRole("region", { name: "Weeknight dinners for four" })
      .getByRole("link", { name: "Open this search" })
      .click();

    await expect(page).toHaveURL("/recipes?q=an+easy+weeknight+dinner&minServings=4");
    await expect(page.getByRole("heading", { name: "Closest to “an easy weeknight dinner”" })).toBeVisible();
  });

  test("shows a kitchen for each featured cuisine that the catalog has, with its number of recipes", async ({
    page,
    api: _api,
  }) => {
    await page.goto("/");
    const kitchens = page.getByRole("region", { name: "Cook by kitchen" });

    await expect(kitchens.getByRole("link", { name: "Italian 3 recipes" })).toBeVisible();
    await expect(kitchens.getByRole("link", { name: "Greek 1 recipe" })).toBeVisible();
    // The seed catalog has no Thai and no Korean recipe. A tile for them would open an empty list.
    await expect(kitchens.getByRole("link")).toHaveCount(6);
    await expect(kitchens.getByRole("link", { name: /Thai|Korean/ })).toHaveCount(0);
  });

  test("a kitchen opens the A to Z list of its cuisine, with no search words", async ({ page, api }) => {
    await page.goto("/");
    await page.getByRole("region", { name: "Cook by kitchen" }).getByRole("link", { name: "Italian 3 recipes" }).click();

    await expect(page).toHaveURL("/recipes?cuisines=italian");
    await expect(page.getByRole("heading", { level: 1, name: "Italian recipes, A to Z" })).toBeVisible();
    await expect(tileNames(page, "Italian recipes, A to Z")).toHaveText([
      "Margherita Pizza",
      "Mushroom Risotto",
      "Spaghetti Carbonara",
    ]);
    expect(listQuery(api.lastRequest("GET", "/recipes")?.search)).toEqual({ pageSize: "24", cuisines: "italian" });
  });

  test("the craving form offers only the kitchens of the catalog", async ({ page, api: _api }) => {
    await page.goto("/");
    const from = page.getByLabel("from", { exact: true });
    await expect(from.getByRole("option")).toHaveText([
      "any kitchen",
      "the French kitchen",
      "the Greek kitchen",
      "the Indian kitchen",
      "the Italian kitchen",
      "the Japanese kitchen",
      "the Mexican kitchen",
    ]);
  });
});

test.describe("the A to Z list", () => {
  test("lists every recipe in order, with no token on the request", async ({ page, api }) => {
    await page.goto("/recipes");

    const list = page.getByRole("region", { name: "All recipes, A to Z" });
    await expect(list.getByRole("status")).toHaveText("12 recipes shown.");
    await expect(tileNames(page, "All recipes, A to Z")).toHaveText([...SEED_NAMES_A_TO_Z]);
    expect(api.lastRequest("GET", "/recipes")).toMatchObject({ search: "?pageSize=24", authorization: null });
  });

  test("has one main heading, and the recipe names are the next level", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(["All recipes, A to Z"]);
    // A short list has no letter headings: twelve recipes under ten letters is noise.
    await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveCount(0);
  });

  test("keeps the token off a public call for a signed-in cook", async ({ page, api }) => {
    await signInAs(page);
    await page.goto("/recipes");
    await expect(page.getByRole("heading", { name: "Greek Salad" })).toBeVisible();

    const publicCalls = api.requests.filter((request) => request.method === "GET" && request.path === "/recipes");
    expect(publicCalls.length).toBeGreaterThan(0);
    expect(publicCalls.map((request) => request.authorization)).toEqual(publicCalls.map(() => null));
  });

  test("pages through the list with the chosen page size and the cursor", async ({ page, api }) => {
    api.recipes.push(ownedRecipe());
    await page.goto("/recipes");
    const list = page.getByRole("region", { name: "All recipes, A to Z" });
    await expect(list.getByRole("status")).toHaveText("13 recipes shown.");

    await page.getByLabel("Per page", { exact: true }).selectOption(SMALL_PAGE);

    await expect(page).toHaveURL("/recipes?pageSize=12");
    await expect(list.getByRole("status")).toHaveText("12 recipes shown. More are available.");
    await expect(list.getByRole("heading", { name: "Vegetable Miso Ramen" })).toBeHidden();

    await page.getByRole("button", { name: "Show more recipes" }).click();

    await expect(list.getByRole("status")).toHaveText("13 recipes shown.");
    await expect(list.getByRole("heading", { name: "Vegetable Miso Ramen" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Show more recipes" })).toBeHidden();
    expect(api.lastRequest("GET", "/recipes")?.search).toBe("?pageSize=12&cursor=12");
  });

  test("keeps the page size after a reload", async ({ page, api }) => {
    await page.goto("/recipes?pageSize=12");
    await expect(page.getByLabel("Per page", { exact: true })).toHaveValue(SMALL_PAGE);
    expect(api.lastRequest("GET", "/recipes")?.search).toBe("?pageSize=12");
  });

  test("opens a recipe from its tile", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await page.getByRole("link", { name: /Greek Salad/ }).click();

    await expect(page).toHaveURL("/recipes/greek-salad");
    await expect(page.getByRole("heading", { level: 1, name: "Greek Salad" })).toBeVisible();
  });

  test("gives a recipe with no photo a cover of colour and type, not a stock photo", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    const tile = page.getByRole("article").filter({ hasText: "Ratatouille" });
    const cover = tile.locator("[data-cover]");

    // A stock photo of another dish reads as a photo of this recipe.
    await expect(tile.locator("img")).toHaveCount(0);
    await expect(cover).toBeVisible();
    await expect(cover).toHaveText("R");
    await expect(cover).toHaveAttribute("aria-hidden", "true");
    const background = await cover.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("gives two recipes of one cuisine the same cover colour, and shows the cook's photo when there is one", async ({
    page,
    api,
  }) => {
    api.recipes.push(ownedRecipe());
    await page.goto("/recipes");
    const colourOf = (name: string): Promise<string> =>
      page
        .getByRole("article")
        .filter({ hasText: name })
        .locator("[data-cover]")
        .evaluate((element) => getComputedStyle(element).backgroundColor);

    expect(await colourOf("Butter Chicken")).toBe(await colourOf("Chana Masala"));
    expect(await colourOf("Butter Chicken")).not.toBe(await colourOf("Greek Salad"));

    const owned = page.getByRole("article").filter({ hasText: "Smoky Jollof Rice" });
    await expect(owned.locator("img")).toHaveAttribute("src", "/images/pantry.jpg");
    await expect(owned.locator("[data-cover]")).toHaveCount(0);
  });

  test("says so when the catalog is empty", async ({ page }) => {
    await installMockApi(page, { recipes: [] });
    await page.goto("/recipes");
    await expect(page.getByRole("heading", { name: "The catalog is empty" })).toBeVisible();
  });

  test("offers a retry when the catalog does not load", async ({ page }) => {
    await installMockApi(page, { failing: ["/recipes"] });
    await page.goto("/recipes");

    await expect(page.getByRole("heading", { name: "The catalog did not load" })).toBeVisible({ timeout: AFTER_RETRIES_MS });
    await expect(page.getByText("The kitchen had a problem on its side. Try again in a moment.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});

test.describe("the A to Z list with filters and no search words", () => {
  test("offers the cuisines of the catalog, each with its number of recipes", async ({ page, api: _api }) => {
    await page.goto("/recipes");

    await expect(filters(page).getByRole("checkbox")).toHaveCount(6);
    await expect(filters(page).getByRole("checkbox", { name: "Italian 3 recipes" })).toHaveCount(1);
    await expect(filters(page).getByRole("checkbox", { name: "Greek 1 recipe" })).toHaveCount(1);
    await expect(filters(page).getByRole("checkbox", { name: /Thai/ })).toHaveCount(0);
    // The number of results per page belongs to a search. The list has its own control.
    await expect(filters(page).getByLabel("Results per page")).toHaveCount(0);
  });

  test("narrows the list by cuisine, and does not run a search", async ({ page, api }) => {
    await page.goto("/recipes");
    await filters(page).getByText("Japanese", { exact: true }).click();

    await expect(page).toHaveURL("/recipes?cuisines=japanese");
    const list = page.getByRole("region", { name: "Japanese recipes, A to Z" });
    await expect(list.getByRole("status")).toHaveText("2 recipes shown.");
    await expect(tileNames(page, "Japanese recipes, A to Z")).toHaveText(["Chicken Teriyaki Bowl", "Vegetable Miso Ramen"]);
    expect(listQuery(api.lastRequest("GET", "/recipes")?.search)).toEqual({ pageSize: "24", cuisines: "japanese" });
    expect(api.requests.filter((request) => request.path === "/recipes/search")).toHaveLength(0);

    await page.getByRole("button", { name: /Only Japanese/ }).click();
    await expect(page).toHaveURL("/recipes");
    await expect(page.getByRole("heading", { level: 1, name: "All recipes, A to Z" })).toBeVisible();
  });

  test("sends an excluded cuisine and the number filters to the list", async ({ page, api }) => {
    await page.goto("/recipes?not=italian,mexican&maxPrep=20&maxCook=30&minServings=2");

    await expect(page.getByRole("heading", { level: 1, name: "Filtered recipes, A to Z" })).toBeVisible();
    await expect(tileNames(page, "Filtered recipes, A to Z")).toHaveText([
      "Chicken Teriyaki Bowl",
      "Greek Salad",
      "Vegetable Miso Ramen",
    ]);
    expect(listQuery(api.lastRequest("GET", "/recipes")?.search)).toEqual({
      pageSize: "24",
      cuisines: "italian,mexican",
      cuisineMode: "exclude",
      maxPrepTimeMinutes: "20",
      maxCookTimeMinutes: "30",
      minServings: "2",
    });
    // An excluded cuisine has the look of an included one, and the word "Not".
    await expect(filters(page).getByRole("checkbox", { name: "Not Italian 3 recipes" })).toBeChecked();
    await expect(filters(page).getByText("Not Italian", { exact: true })).not.toHaveCSS("text-decoration-line", "line-through");
  });

  test("keeps the filters when the page size changes, and when more recipes load", async ({ page, api }) => {
    await page.goto("/recipes?not=greek&pageSize=12");
    const list = page.getByRole("region", { name: "Filtered recipes, A to Z" });
    await expect(list.getByRole("status")).toHaveText("11 recipes shown.");

    await page.getByLabel("Per page", { exact: true }).selectOption("24");

    await expect(page).toHaveURL("/recipes?not=greek");
    await expect.poll(() => listQuery(api.lastRequest("GET", "/recipes")?.search)).toEqual({
      pageSize: "24",
      cuisines: "greek",
      cuisineMode: "exclude",
    });
  });

  test("says so when no recipe fits, and offers to clear the filters", async ({ page, api: _api }) => {
    await page.goto("/recipes?cuisines=greek&minServings=8");
    const list = page.getByRole("region", { name: "Greek recipes, A to Z" });

    await expect(list.getByRole("heading", { name: "No recipe fits these filters" })).toBeVisible();
    await list.getByRole("button", { name: "Clear filters" }).click();

    await expect(page).toHaveURL("/recipes");
    await expect(tileNames(page, "All recipes, A to Z")).toHaveCount(12);
  });

  test("keeps the filters when a search is cleared", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew&maxCook=45");
    await expect(page.getByRole("heading", { level: 1, name: "Closest to “stew”" })).toBeVisible();

    await page.getByRole("button", { name: "Clear search" }).click();

    await expect(page).toHaveURL("/recipes?maxCook=45");
    await expect(page.getByRole("heading", { level: 1, name: "Filtered recipes, A to Z" })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Describe what you want to cook" })).toHaveValue("");
  });
});

test.describe("other pages", () => {
  test("the footer leads to the photo credits", async ({ page, api: _api }) => {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "Photo credits" }).click();

    await expect(page).toHaveURL("/credits");
    await expect(page.getByRole("heading", { level: 1, name: "Photo credits" })).toBeVisible();
    await expect(page.getByRole("main").getByText(/^Photo by /).first()).toBeVisible();
  });

  test("an unknown address explains itself", async ({ page, api: _api }) => {
    await page.goto("/no/such/page");
    await expect(page.getByRole("heading", { level: 1, name: "This page is not on the menu" })).toBeVisible();
    await page.getByRole("link", { name: "Browse all recipes" }).click();
    await expect(page).toHaveURL("/recipes");
  });
});
