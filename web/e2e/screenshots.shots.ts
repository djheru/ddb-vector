import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { installMockApi } from "./support/mockApi";
import { OWNED_RECIPE_ID, ownedRecipe, seedRecipes } from "./support/recipes";
import { signInAs, test } from "./support/test";

const OUTPUT_DIR =
  process.env.SHOTS_DIR ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.playwright-mcp");

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const NARROW_PHONE = { width: 360, height: 740 } as const;
const SMALLEST_PHONE = { width: 320, height: 640 } as const;
const LAPTOP = { width: 1280, height: 720 } as const;

const settle = async (page: Page): Promise<void> => {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  // Lazy photos below the fold load only when they come near the viewport.
  await page.evaluate(async () => {
    const step = window.innerHeight;
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle");
};

const shoot = async (page: Page, name: string, fullPage = true): Promise<void> => {
  await settle(page);
  await page.screenshot({ path: path.join(OUTPUT_DIR, `previa-${name}.png`), fullPage });
};

test.use({ reducedMotion: "reduce" });

test.describe("desktop", () => {
  test.use({ viewport: DESKTOP });

  test("home", async ({ page, api: _api }) => {
    await page.goto("/");
    await shoot(page, "home-desktop");
  });

  test("browse", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await shoot(page, "browse-desktop");
  });

  test("search", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=smoky+chicken+with+chipotle&not=italian&maxCook=45");
    await shoot(page, "search-desktop");
  });

  test("detail", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto(`/recipes/${OWNED_RECIPE_ID}`);
    await shoot(page, "detail-desktop");
  });

  test("detail without photo", async ({ page, api: _api }) => {
    await page.goto("/recipes/spaghetti-carbonara");
    await shoot(page, "detail-cover-desktop");
  });

  test("cook mode", async ({ page, api: _api }) => {
    await page.goto("/recipes/spaghetti-carbonara?cook=1&have=0.2");
    await shoot(page, "cook-desktop");
  });

  test("browse with filters", async ({ page, api: _api }) => {
    await page.goto("/recipes?not=italian&maxCook=45");
    await shoot(page, "browse-filtered-desktop");
  });

  test("search with no close match", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=birthday+cake+frosting");
    await shoot(page, "search-loose-desktop", false);
  });

  test("search with no result", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew&cuisines=vietnamese");
    await shoot(page, "search-empty-desktop", false);
  });

  test("new recipe", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto("/recipes/new");
    await page.getByLabel("Name", { exact: true }).fill("Weeknight Dal Tadka");
    await page.getByLabel("Cuisine", { exact: true }).fill("Indian");
    await page
      .getByLabel("Description")
      .fill("Yellow lentils finished with cumin, garlic, and chili sizzled in ghee.");
    // The action bar sticks to the viewport, so a full-page capture would draw it mid-page.
    await shoot(page, "editor-desktop", false);
  });

  test("my recipes", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto("/me/recipes");
    await shoot(page, "my-recipes-desktop");
  });

  test("sign in", async ({ page, api: _api }) => {
    await page.goto("/sign-in");
    await shoot(page, "sign-in-desktop", false);
  });

  test("create account", async ({ page, api: _api }) => {
    await page.goto("/sign-up");
    await page.getByLabel("Password", { exact: true }).fill("Simmer");
    await shoot(page, "sign-up-desktop", false);
  });

  test("credits", async ({ page, api: _api }) => {
    await page.goto("/credits");
    await shoot(page, "credits-desktop");
  });
});

test.describe("phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("home", async ({ page, api: _api }) => {
    await page.goto("/");
    await shoot(page, "home-phone");
  });

  test("home, first screen", async ({ page, api: _api }) => {
    await page.goto("/");
    await shoot(page, "home-phone-fold", false);
  });

  test("menu", async ({ page, api: _api }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    await shoot(page, "menu-phone", false);
  });

  test("search", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=smoky+chicken+with+chipotle&maxCook=45");
    await shoot(page, "search-phone");
  });

  test("detail", async ({ page, api: _api }) => {
    await page.goto("/recipes/spaghetti-carbonara");
    await shoot(page, "detail-phone");
  });

  test("new recipe", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto("/recipes/new");
    await shoot(page, "editor-phone", false);
  });
});

test.describe("laptop", () => {
  test.use({ viewport: LAPTOP });

  test("browse", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await shoot(page, "browse-laptop", false);
  });

  test("search", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=smoky+chicken+with+chipotle&not=italian&maxCook=45");
    await shoot(page, "search-laptop", false);
  });
});

test.describe("phone, new states", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("browse, first screen", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await shoot(page, "browse-phone-fold", false);
  });

  test("search with filters, first screen", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=smoky+chicken+with+chipotle&not=italian&maxCook=45&minServings=2");
    await shoot(page, "search-phone-fold", false);
  });

  test("filter sheet", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=chicken&not=italian");
    await page.getByRole("button", { name: /^Filters/ }).click();
    await page.getByRole("dialog", { name: "Filters" }).waitFor();
    await shoot(page, "filter-sheet-phone", false);
  });

  test("search with no result", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew&cuisines=vietnamese");
    await shoot(page, "search-empty-phone", false);
  });

  test("cook mode", async ({ page, api: _api }) => {
    await page.goto("/recipes/spaghetti-carbonara?cook=1&have=0.2");
    await shoot(page, "cook-phone");
  });

  test("detail, first screen", async ({ page, api: _api }) => {
    await page.goto("/recipes/spaghetti-carbonara");
    await shoot(page, "detail-phone-fold", false);
  });
});

test.describe("smallest phone", () => {
  test.use({ viewport: SMALLEST_PHONE, hasTouch: true, isMobile: true });

  test("home, first screen", async ({ page, api: _api }) => {
    await page.goto("/");
    await shoot(page, "home-320", false);
  });

  test("browse", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await shoot(page, "browse-320", false);
  });

  test("credits, with the search in the top bar", async ({ page, api: _api }) => {
    await page.goto("/credits");
    await shoot(page, "credits-320", false);
  });
});

test.describe("narrow phone", () => {
  test.use({ viewport: NARROW_PHONE, hasTouch: true, isMobile: true });

  test("home", async ({ page, api: _api }) => {
    await page.goto("/");
    await shoot(page, "home-360");
  });

  test("browse", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await shoot(page, "browse-360");
  });
});
