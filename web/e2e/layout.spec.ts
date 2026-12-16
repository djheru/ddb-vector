import { expectNoSidewaysScroll } from "./support/layout";
import { OWNED_RECIPE_ID, ownedRecipe } from "./support/recipes";
import { signInAs, test } from "./support/test";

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
      await expectNoSidewaysScroll(page, PUBLIC_ROUTES, ` at ${width} px`);
    });

    test("signed-in pages do not scroll sideways", async ({ page, api }) => {
      api.recipes.push(ownedRecipe());
      await signInAs(page);
      await expectNoSidewaysScroll(page, SIGNED_IN_ROUTES, ` at ${width} px`);
    });
  });
}
