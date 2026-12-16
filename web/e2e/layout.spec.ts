import { sidewaysOverflow } from "./support/layout";
import { OWNED_RECIPE_ID, ownedRecipe } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

const WIDTHS = [1440, 1024, 768] as const;
const VIEWPORT_HEIGHT = 900;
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

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: VIEWPORT_HEIGHT } });

    test("public pages do not scroll sideways", async ({ page, api: _api }) => {
      for (const route of PUBLIC_ROUTES) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        expect(await sidewaysOverflow(page), `${route} at ${width} px`).toEqual([]);
      }
    });

    test("signed-in pages do not scroll sideways", async ({ page, api }) => {
      api.recipes.push(ownedRecipe());
      await signInAs(page);
      for (const route of SIGNED_IN_ROUTES) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        expect(await sidewaysOverflow(page), `${route} at ${width} px`).toEqual([]);
      }
    });
  });
}
