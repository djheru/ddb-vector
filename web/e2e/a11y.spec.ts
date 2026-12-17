import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { installMockApi } from "./support/mockApi";
import { OWNED_RECIPE_ID, ownedRecipe, seedRecipes } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

/** WCAG 2.2, levels A and AA: the level that the app aims at (web/DESIGN.md). */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] as const;
const PHONE = { width: 390, height: 844 } as const;
/**
 * An audit runs every rule on every element of the page, so it needs more time
 * than a test that reads one thing. On a build machine with 2 CPUs, one audit
 * in WebKit took 8 to 37 seconds; a plain page test took 8. The limit of an
 * audit is three times the default limit of a test.
 */
const AUDIT_TIMEOUT_MS = 90_000;

const PUBLIC_PAGES = [
  ["the home page", "/"],
  ["the A to Z list", "/recipes"],
  ["the A to Z list with filters", "/recipes?not=italian&maxCook=45"],
  ["a search with filters", "/recipes?q=smoky+chicken&not=italian&maxCook=45"],
  ["a search with no close match", "/recipes?q=birthday+cake+frosting"],
  ["a search with no result", "/recipes?q=stew&cuisines=vietnamese"],
  ["a recipe", "/recipes/spaghetti-carbonara"],
  ["cook mode", "/recipes/spaghetti-carbonara?cook=1&have=0.2"],
  ["a recipe that does not exist", "/recipes/not-a-recipe"],
  ["sign in", "/sign-in"],
  ["sign up", "/sign-up"],
  ["the email code page", "/confirm?email=ada%40example.com"],
  ["the password reset page", "/reset-password"],
  ["the photo credits", "/credits"],
  ["an unknown address", "/no/such/page"],
] as const;

const SIGNED_IN_PAGES = [
  ["the new recipe form", "/recipes/new"],
  ["the cook's own list", "/me/recipes"],
  ["the cook's own recipe", `/recipes/${OWNED_RECIPE_ID}`],
  ["the edit form", `/recipes/${OWNED_RECIPE_ID}/edit`],
] as const;

/**
 * The one known false result. The wordmark draws its "i" as a dotless letter
 * with the lamp as its dot. The rule compares characters, so it does not find
 * "Previa" in the visible text. The name of the link starts with the word that a
 * person reads and says, which is what WCAG 2.5.3 asks for.
 */
const LABEL_IN_NAME_RULE = "label-content-name-mismatch";
const WORDMARK_NAME = 'aria-label="Previa, home"';

/** One line for each element that breaks a rule: the rule, what it asks for, and the element. */
const violationsOf = async (page: Page): Promise<string[]> => {
  const { violations } = await new AxeBuilder({ page }).withTags([...WCAG_TAGS]).analyze();
  return violations.flatMap(({ id, help, nodes }) =>
    nodes
      .filter((node) => !(id === LABEL_IN_NAME_RULE && node.html.includes(WORDMARK_NAME)))
      .map((node) => `${id}: ${help}. Element: ${node.target.join(" ")}`),
  );
};

const settle = async (page: Page): Promise<void> => {
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
};

// An element in the middle of a fade has a contrast that the page never keeps.
test.use({ reducedMotion: "reduce" });
test.describe.configure({ timeout: AUDIT_TIMEOUT_MS });

test.describe("accessibility rules that a program can check", () => {
  for (const [name, route] of PUBLIC_PAGES) {
    test(`${name} breaks no rule`, async ({ page, api: _api }) => {
      await page.goto(route);
      await settle(page);
      expect(await violationsOf(page)).toEqual([]);
    });
  }

  for (const [name, route] of SIGNED_IN_PAGES) {
    test(`${name} breaks no rule`, async ({ page }) => {
      await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
      await signInAs(page);
      await page.goto(route);
      await settle(page);
      expect(await violationsOf(page)).toEqual([]);
    });
  }

  test("the delete confirmation breaks no rule", async ({ page }) => {
    await installMockApi(page, { recipes: [...seedRecipes(), ownedRecipe()] });
    await signInAs(page);
    await page.goto(`/recipes/${OWNED_RECIPE_ID}`);
    await page.getByRole("button", { name: "Delete recipe" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await violationsOf(page)).toEqual([]);
  });
});

test.describe("accessibility rules at a phone width", () => {
  test.use({ viewport: PHONE });

  test("the open menu breaks no rule", async ({ page, api: _api }) => {
    await page.goto("/");
    await settle(page);
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
    expect(await violationsOf(page)).toEqual([]);
  });

  test("the open filter sheet breaks no rule", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=chicken&not=italian");
    await settle(page);
    await page.getByRole("button", { name: /^Filters/ }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    expect(await violationsOf(page)).toEqual([]);
  });

  for (const [name, route] of [PUBLIC_PAGES[0], PUBLIC_PAGES[1], PUBLIC_PAGES[3], PUBLIC_PAGES[6], PUBLIC_PAGES[7]]) {
    test(`${name} breaks no rule`, async ({ page, api: _api }) => {
      await page.goto(route);
      await settle(page);
      expect(await violationsOf(page)).toEqual([]);
    });
  }
});
