import { sidewaysOverflow } from "./support/layout";
import { installMockApi } from "./support/mockApi";
import { OWNED_RECIPE_ID, ownedRecipe, seedRecipes } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

/** WCAG 2.2 target size (minimum) is 24 px. The app aims at 44 px for main controls. */
const COMFORTABLE_TARGET_PX = 44;
const NARROW_PHONE = { width: 360, height: 740 } as const;
const PUBLIC_ROUTES = [
  "/",
  "/recipes",
  "/recipes?q=smoky+chicken&not=italian&maxCook=45",
  "/recipes/spaghetti-carbonara",
  "/sign-in",
  "/sign-up",
  "/credits",
] as const;
const SIGNED_IN_ROUTES = ["/recipes/new", "/me/recipes", `/recipes/${OWNED_RECIPE_ID}`] as const;

test.describe("on a phone", () => {
  test("the menu drawer holds the navigation and the account", async ({ page, api: _api }) => {
    await page.goto("/");
    // The rail of the wide layout is not shown on a phone.
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();

    await page.getByRole("button", { name: "Open menu" }).click();

    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer.getByRole("navigation", { name: "Main" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Create account" })).toBeVisible();
    await drawer.getByRole("link", { name: "Recipes", exact: true }).click();

    await expect(page).toHaveURL("/recipes");
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("heading", { name: "All recipes, A to Z" })).toBeVisible();
  });

  test("the menu closes with its button and with the Escape key", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    const drawer = page.getByRole("dialog", { name: "Menu" });

    await page.getByRole("button", { name: "Open menu" }).click();
    await drawer.getByRole("button", { name: "Close menu" }).click();
    await expect(drawer).toBeHidden();

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    // The menu opens again after an Escape: the page did not lose track of it.
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(drawer).toBeVisible();
  });

  test("the craving form runs a search", async ({ page, api }) => {
    await page.goto("/");

    await page.getByLabel("Tonight I’m craving").fill("a bowl of noodles");
    await page.getByLabel("cooked in", { exact: true }).selectOption({ label: "30 min or less" });
    await page.getByRole("button", { name: "Find recipes" }).click();

    await expect(page).toHaveURL("/recipes?q=a+bowl+of+noodles&maxCook=30");
    await expect(page.getByRole("heading", { name: "Closest to “a bowl of noodles”" })).toBeVisible();
    expect(api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "a bowl of noodles",
      topK: 10,
      maxCookTimeMinutes: 30,
    });
  });

  test("the filters open from a button, and a change runs the search again", async ({ page, api }) => {
    await page.goto("/recipes?q=chicken");
    const filters = page.getByRole("complementary", { name: "Search filters" });
    await expect(filters).toBeHidden();

    const toggle = page.getByRole("button", { name: /^Filters/ });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(filters).toBeVisible();
    await filters.getByLabel("Serves at least").selectOption("6");

    await expect(page).toHaveURL("/recipes?q=chicken&minServings=6");
    await expect(toggle).toHaveText("Filters (1)");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "chicken",
      topK: 10,
      minServings: 6,
    });
  });

  test("a recipe page reads top to bottom, and a signed-in cook can rate it", async ({ page, api }) => {
    await signInAs(page);
    await page.goto("/recipes/spaghetti-carbonara");

    await expect(page.getByRole("heading", { level: 1, name: "Spaghetti Carbonara" })).toBeVisible();
    const ingredients = await page.getByRole("heading", { name: "Ingredients" }).boundingBox();
    const method = await page.getByRole("heading", { name: "Method" }).boundingBox();
    expect(ingredients && method && ingredients.y < method.y).toBe(true);

    await page.getByRole("region", { name: "Rating" }).locator("label").filter({ hasText: "4 stars" }).tap();

    await expect(page.getByRole("status").filter({ hasText: "Rating saved" })).toBeVisible();
    expect(api.lastRequest("PUT", "/recipes/spaghetti-carbonara/rating")?.body).toEqual({ rating: 4 });
  });

  test("the main controls are large enough for a thumb", async ({ page, api: _api }) => {
    await page.goto("/");
    for (const control of [
      page.getByRole("button", { name: "Open menu" }),
      page.getByRole("button", { name: "Find recipes" }),
    ]) {
      const box = await control.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(COMFORTABLE_TARGET_PX);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(COMFORTABLE_TARGET_PX);
    }
  });

  test("no public page scrolls sideways", async ({ page, api: _api }) => {
    for (const route of PUBLIC_ROUTES) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysOverflow(page), route).toEqual([]);
    }
  });

  test("no signed-in page scrolls sideways", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    for (const route of SIGNED_IN_ROUTES) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysOverflow(page), route).toEqual([]);
    }
  });
});

test.describe("on a 360 px phone", () => {
  test.use({ viewport: NARROW_PHONE });

  test("no page scrolls sideways", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    for (const route of [...PUBLIC_ROUTES.filter((route) => !route.startsWith("/sign-")), ...SIGNED_IN_ROUTES]) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysOverflow(page), route).toEqual([]);
    }
  });

  test("the sign-in and sign-up forms fit", async ({ page, api: _api }) => {
    for (const route of ["/sign-in", "/sign-up", "/confirm?email=ada%40example.com", "/reset-password"]) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysOverflow(page), route).toEqual([]);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });
});
