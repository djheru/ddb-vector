import type { Locator, Page } from "@playwright/test";
import { expectNoSidewaysScroll, giveSweepTime, sidewaysOverflow } from "./support/layout";
import { installMockApi } from "./support/mockApi";
import { OWNED_RECIPE_ID, ownedRecipe, seedRecipes } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

/** WCAG 2.2 target size (minimum) is 24 px. The app gives a finger 44 px (web/DESIGN.md). */
const COMFORTABLE_TARGET_PX = 44;
/** A box can be a fraction of a pixel short after the browser rounds the layout. */
const TARGET_TOLERANCE_PX = 0.5;
const NARROW_PHONE = { width: 360, height: 740 } as const;
/** The narrowest phone in use, and the width that WCAG 1.4.10 (Reflow) names. */
const SMALLEST_PHONE = { width: 320, height: 640 } as const;
const PUBLIC_ROUTES = [
  "/",
  "/recipes",
  "/recipes?cuisines=italian&maxCook=45",
  "/recipes?q=smoky+chicken&not=italian&maxCook=45",
  "/recipes?q=stew&cuisines=vietnamese",
  "/recipes/spaghetti-carbonara",
  "/recipes/spaghetti-carbonara?cook=1&have=0.2",
  "/sign-in",
  "/sign-up",
  "/credits",
] as const;
const AUTH_ROUTES = ["/sign-in", "/sign-up", "/confirm?email=ada%40example.com", "/reset-password"] as const;
const SIGNED_IN_ROUTES = ["/recipes/new", "/me/recipes", `/recipes/${OWNED_RECIPE_ID}`] as const;

const filterSheet = (page: Page) => page.getByRole("dialog", { name: "Filters" });

/** Fails with the name of the control when a finger cannot hit it with ease. */
const expectThumbSized = async (control: Locator, what: string): Promise<void> => {
  await expect(control, what).toBeVisible();
  const box = await control.boundingBox();
  expect(box?.height ?? 0, `${what}: height`).toBeGreaterThanOrEqual(COMFORTABLE_TARGET_PX - TARGET_TOLERANCE_PX);
  expect(box?.width ?? 0, `${what}: width`).toBeGreaterThanOrEqual(COMFORTABLE_TARGET_PX - TARGET_TOLERANCE_PX);
};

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

  test("the filters open in a sheet, and a change runs the search again", async ({ page, api }) => {
    await page.goto("/recipes?q=chicken");
    const sheet = filterSheet(page);
    await expect(sheet).toBeHidden();
    // The filters are not on the page until the person asks for them.
    await expect(page.getByLabel("Serves at least")).toHaveCount(0);

    const open = page.getByRole("button", { name: /^Filters/ });
    await open.click();
    await expect(sheet).toBeVisible();
    await sheet.getByLabel("Serves at least").selectOption("6");

    await expect(page).toHaveURL("/recipes?q=chicken&minServings=6");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "chicken",
      topK: 10,
      minServings: 6,
    });
    // The bar at the foot of the sheet names what the person gets.
    await sheet.getByRole("button", { name: "Show 2 recipes" }).click();

    await expect(sheet).toBeHidden();
    await expect(open).toHaveText("Filters (1)");
    await expect(page.getByRole("article")).toHaveCount(2);
  });

  test("the sheet closes with its button, with the Escape key, and opens again", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    const sheet = filterSheet(page);
    const open = page.getByRole("button", { name: /^Filters/ });

    await open.click();
    await sheet.getByRole("button", { name: "Close filters" }).click();
    await expect(sheet).toBeHidden();

    await open.click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await open.click();
    await expect(sheet).toBeVisible();
  });

  test("the sheet narrows the A to Z list with no search words", async ({ page, api }) => {
    await page.goto("/recipes");
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = filterSheet(page);

    await sheet.getByText("Japanese", { exact: true }).click();

    await expect(page).toHaveURL("/recipes?cuisines=japanese");
    await sheet.getByRole("button", { name: "Show 2 recipes" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Japanese recipes, A to Z" })).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(2);
    expect(api.lastRequest("GET", "/recipes")?.search).toBe("?pageSize=24&cuisines=japanese");
  });

  test("the sheet says so when the filters leave nothing", async ({ page, api: _api }) => {
    await page.goto("/recipes?cuisines=greek");
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = filterSheet(page);

    await sheet.getByLabel("Serves at least").selectOption("8");

    await expect(sheet.getByRole("button", { name: "No recipe fits" })).toBeVisible();
  });

  test("the first result is in the upper half of the first screen", async ({ page, api: _api }) => {
    // The filters were a block above the results. A phone showed the first result below the fold.
    for (const route of [
      "/recipes",
      "/recipes?q=chicken",
      "/recipes?q=smoky+chicken&not=italian&maxCook=45&minServings=2",
    ]) {
      await page.goto(route);
      const first = page.getByRole("article").first();
      await expect(first, route).toBeVisible();
      const box = await first.boundingBox();
      const screenHeight = page.viewportSize()?.height ?? 0;
      expect(box?.y ?? Infinity, route).toBeLessThan(screenHeight / 2);
    }
  });

  test("the active filters stay on one row that scrolls, and do not push the results down", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=chicken&not=italian,greek,french&maxPrep=30&maxCook=45&minServings=2");
    const row = page.getByRole("button", { name: /^Filters/ }).locator("..");

    await expect(page.getByRole("button", { name: /Remove this filter/ })).toHaveCount(4);
    const box = await row.boundingBox();
    expect(box?.height ?? Infinity).toBeLessThan(COMFORTABLE_TARGET_PX * 1.5);
    expect(await sidewaysOverflow(page)).toEqual([]);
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

  test("the phone reports a coarse pointer, so the touch sizes apply", async ({ page, api: _api }) => {
    await page.goto("/");
    expect(await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches)).toBe(true);
  });

  test("the controls of the home page are large enough for a thumb", async ({ page, api: _api }) => {
    await page.goto("/");
    const banner = page.getByRole("banner");
    await expectThumbSized(banner.getByRole("button", { name: "Open menu" }), "Open menu");
    await expectThumbSized(banner.getByRole("link", { name: "Add a recipe" }), "Add a recipe in the top bar");
    await expectThumbSized(page.getByRole("button", { name: "Find recipes" }), "Find recipes");
    await expectThumbSized(page.getByLabel("from", { exact: true }), "the kitchen select");
    await expectThumbSized(page.getByLabel("cooked in", { exact: true }), "the time select");
    await expectThumbSized(
      page.getByRole("link", { name: "something spicy with chicken" }),
      "an example craving",
    );
    await expectThumbSized(page.getByRole("link", { name: "Open this search" }).first(), "Open this search");
    const footer = page.getByRole("navigation", { name: "Footer" });
    await expectThumbSized(footer.getByRole("link", { name: "All recipes" }), "the footer link All recipes");
    await expectThumbSized(footer.getByRole("link", { name: "Photo credits" }), "the footer link Photo credits");

    await banner.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expectThumbSized(drawer.getByRole("link", { name: "Recipes", exact: true }), "a menu link");
    await expectThumbSized(drawer.getByRole("link", { name: "Smoky, with chicken" }), "a craving in the menu");
    await expectThumbSized(drawer.getByRole("link", { name: "Create account" }), "Create account");
  });

  test("the controls of the recipes page and its filter sheet are large enough for a thumb", async ({
    page,
    api: _api,
  }) => {
    await page.goto("/recipes?q=chicken&maxCook=45");
    await expectThumbSized(page.getByRole("button", { name: "Search", exact: true }), "Search");
    await expectThumbSized(page.getByRole("button", { name: "Clear search" }), "Clear search");
    await expectThumbSized(page.getByRole("button", { name: /Cook 45 min or less/ }), "a filter chip");
    const open = page.getByRole("button", { name: /^Filters/ });
    await expectThumbSized(open, "Filters");

    await open.click();
    const sheet = filterSheet(page);
    await expectThumbSized(sheet.locator("label").filter({ hasText: "Only these" }), "the mode Only these");
    await expectThumbSized(sheet.locator("label").filter({ hasText: "Not these" }), "the mode Not these");
    await expectThumbSized(sheet.locator("label").filter({ hasText: "Greek" }), "a cuisine chip");
    await expectThumbSized(sheet.getByLabel("Max cook time"), "a filter select");
    await expectThumbSized(sheet.getByRole("button", { name: "Clear filters" }), "Clear filters");
    await expectThumbSized(sheet.getByRole("button", { name: "Close filters" }), "Close filters");
    await expectThumbSized(sheet.getByRole("button", { name: /^Show / }), "the button at the foot of the sheet");
  });

  test("the controls of a recipe and of cook mode are large enough for a thumb", async ({ page, api: _api }) => {
    await page.goto("/recipes/spaghetti-carbonara");
    await expectThumbSized(
      page.getByRole("list", { name: "Cuisine and dietary tags" }).getByRole("link", { name: "Italian" }),
      "the cuisine tag",
    );
    await expectThumbSized(page.getByRole("link", { name: "Start cooking" }), "Start cooking");
    const ingredients = page.getByRole("region", { name: "Ingredients" });
    await expectThumbSized(ingredients.locator("label").first(), "an ingredient row");
    await ingredients.locator("label").first().click();
    await expectThumbSized(ingredients.getByRole("button", { name: "Clear ticks" }), "Clear ticks");

    await page.getByRole("link", { name: "Start cooking" }).click();
    await expectThumbSized(page.getByRole("link", { name: "Leave cook mode" }), "Leave cook mode");
    await expectThumbSized(ingredients.locator("label").first(), "an ingredient row in cook mode");
  });

  test("no public page scrolls sideways", async ({ page, api: _api }) => {
    await expectNoSidewaysScroll(page, PUBLIC_ROUTES);
  });

  test("no signed-in page scrolls sideways", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await expectNoSidewaysScroll(page, SIGNED_IN_ROUTES);
  });
});

test.describe("on a 360 px phone", () => {
  test.use({ viewport: NARROW_PHONE });

  test("no page scrolls sideways", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await expectNoSidewaysScroll(page, [...PUBLIC_ROUTES.filter((route) => !route.startsWith("/sign-")), ...SIGNED_IN_ROUTES]);
  });

  test("the sign-in and sign-up forms fit", async ({ page, api: _api }) => {
    giveSweepTime(AUTH_ROUTES.length);
    for (const route of AUTH_ROUTES) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysOverflow(page), route).toEqual([]);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });
});

test.describe("on a 320 px phone", () => {
  test.use({ viewport: SMALLEST_PHONE });

  test("no page scrolls sideways for a visitor", async ({ page, api: _api }) => {
    await expectNoSidewaysScroll(page, [...PUBLIC_ROUTES, ...AUTH_ROUTES]);
  });

  test("no page scrolls sideways for a signed-in cook", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await expectNoSidewaysScroll(page, [...PUBLIC_ROUTES.filter((route) => !route.startsWith("/sign-")), ...SIGNED_IN_ROUTES]);
  });

  test("the top bar keeps its controls on the screen, and Sign in moves to the menu", async ({ page, api: _api }) => {
    await page.goto("/credits");
    const banner = page.getByRole("banner");
    const add = banner.getByRole("link", { name: "Add a recipe" });

    // The link shows its icon only at this width. Its name stays.
    await expectThumbSized(add, "Add a recipe in the top bar");
    for (const control of [banner.getByRole("button", { name: "Open menu" }), add]) {
      const box = await control.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(SMALLEST_PHONE.width);
    }
    await expect(banner.getByRole("link", { name: "Sign in" })).toBeHidden();

    await banner.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("the filter sheet fits, with its button on the screen", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = filterSheet(page);
    await expect(sheet).toBeVisible();

    expect(await sidewaysOverflow(page)).toEqual([]);
    const foot = await sheet.getByRole("button", { name: /^Show / }).boundingBox();
    expect((foot?.y ?? Infinity) + (foot?.height ?? 0)).toBeLessThanOrEqual(SMALLEST_PHONE.height);
    expect((foot?.x ?? 0) + (foot?.width ?? Infinity)).toBeLessThanOrEqual(SMALLEST_PHONE.width);
  });
});
