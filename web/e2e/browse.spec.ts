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

  test("a kitchen opens a search that is limited to its cuisine", async ({ page, api }) => {
    await page.goto("/");
    await page.getByRole("region", { name: "Cook by kitchen" }).getByRole("link", { name: "Italian" }).click();

    await expect(page).toHaveURL("/recipes?q=italian+cooking&cuisines=italian");
    await expect(page.getByRole("list").filter({ has: page.getByRole("meter") }).getByRole("heading", { level: 3 })).toHaveText([
      "Margherita Pizza",
      "Mushroom Risotto",
      "Spaghetti Carbonara",
    ]);
    expect(api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "italian cooking",
      cuisine: "italian",
      topK: 10,
    });
  });
});

test.describe("the A to Z list", () => {
  test("lists every recipe in order, with no token on the request", async ({ page, api }) => {
    await page.goto("/recipes");

    const list = page.getByRole("region", { name: "All recipes, A to Z" });
    await expect(list.getByRole("status")).toHaveText("12 recipes shown.");
    await expect(list.getByRole("heading", { level: 3 })).toHaveText([...SEED_NAMES_A_TO_Z]);
    expect(api.lastRequest("GET", "/recipes")).toMatchObject({ search: "?pageSize=24", authorization: null });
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

  test("gives a recipe with no photo a cover that needs no description", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    const tile = page.getByRole("article").filter({ hasText: "Ratatouille" });
    await expect(tile.locator("img")).toHaveAttribute("alt", "");
    await expect(tile.locator("img")).toHaveJSProperty("complete", true);
    expect(await tile.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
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
