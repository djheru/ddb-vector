import type { Page } from "@playwright/test";
import { installMockApi } from "./support/mockApi";
import { expect, slowDevice, test } from "./support/test";

const AFTER_RETRIES_MS = 20_000;

const filters = (page: Page) => page.getByRole("complementary", { name: "Search filters" });
const resultNames = (page: Page) =>
  page.getByRole("list").filter({ has: page.getByRole("meter") }).getByRole("heading", { level: 3 });

test.describe("the craving form on the home page", () => {
  test("turns the sentence into a search with a cuisine and a time limit", async ({ page, api }) => {
    await page.goto("/");

    await page.getByLabel("Tonight I’m craving").fill("a smoky stew");
    await page.getByLabel("from", { exact: true }).selectOption({ label: "the Mexican kitchen" });
    await page.getByLabel("cooked in", { exact: true }).selectOption({ label: "45 min or less" });
    await page.getByRole("button", { name: "Find recipes" }).click();

    await expect(page).toHaveURL("/recipes?q=a+smoky+stew&cuisines=mexican&maxCook=45");
    await expect(page.getByRole("heading", { name: "Closest to “a smoky stew”" })).toBeVisible();
    await expect(resultNames(page).first()).toHaveText("Spicy Chicken Stew");
    expect(api.lastRequest("POST", "/recipes/search")).toMatchObject({
      authorization: null,
      body: { query: "a smoky stew", cuisine: "mexican", maxCookTimeMinutes: 45, topK: 10 },
    });
  });
});

test.describe("search on the recipes page", () => {
  test("ranks the results and names the match, with no raw score", async ({ page, api: _api }) => {
    await page.goto("/recipes");
    await page.getByRole("searchbox", { name: "Describe what you want to cook" }).fill("smoky chicken with chipotle");
    await page.getByRole("button", { name: "Search", exact: true }).click();

    await expect(page).toHaveURL("/recipes?q=smoky+chicken+with+chipotle");
    await expect(page.getByText("10 recipes, best match first. More are available.")).toBeVisible();
    const first = page.getByRole("article").first();
    await expect(first.getByRole("heading", { level: 3 })).toHaveText("Chicken Tinga Tacos");
    await expect(first.getByRole("meter", { name: "Match" })).toHaveAttribute("aria-valuetext", "Closest match");
    await expect(page.getByRole("meter").last()).toHaveAttribute("aria-valuetext", "Related");

    // The similarity is a compressed score. The page must never print it.
    const text = await page.getByRole("main").innerText();
    expect(text).not.toMatch(/\d\.\d{2,}/);
    expect(text).not.toMatch(/\d\s?%/);
    expect(text.toLowerCase()).not.toContain("distance");
  });

  test("sends every filter to the API and keeps it in the address", async ({ page, api }) => {
    await page.goto("/recipes?q=chicken");
    await expect(resultNames(page).first()).toBeVisible();

    await filters(page).getByText("Not these").click();
    await filters(page).getByText("Italian", { exact: true }).click();
    await filters(page).getByText("Greek", { exact: true }).click();
    await filters(page).getByLabel("Max prep time").selectOption({ label: "30 min" });
    await filters(page).getByLabel("Max cook time").selectOption({ label: "45 min" });
    await filters(page).getByLabel("Serves at least").selectOption("4");
    await filters(page).getByLabel("Results per page").selectOption("5");

    await expect(page).toHaveURL("/recipes?q=chicken&not=greek%2Citalian&maxPrep=30&maxCook=45&minServings=4&topK=5");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "chicken",
      topK: 5,
      excludeCuisines: ["greek", "italian"],
      maxPrepTimeMinutes: 30,
      maxCookTimeMinutes: 45,
      minServings: 4,
    });
    // One chip for each of the four filters. "Results per page" is not a filter.
    await expect(page.getByRole("button", { name: /Remove this filter/ })).toHaveCount(4);
    // Every result obeys the filters: no Italian or Greek dish, four servings or more.
    await expect(resultNames(page)).toHaveText([
      "Butter Chicken",
      "Chicken Tinga Tacos",
      "Spicy Chicken Stew",
      "Black Bean Enchiladas",
      "Chana Masala",
    ]);
  });

  test("uses one cuisine, then a list, for the “only these” mode", async ({ page, api }) => {
    await page.goto("/recipes?q=dinner");
    await expect(resultNames(page).first()).toBeVisible();

    await filters(page).getByText("Only these").click();
    await filters(page).getByText("Japanese", { exact: true }).click();
    await expect(page).toHaveURL("/recipes?q=dinner&cuisines=japanese");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "dinner",
      topK: 10,
      cuisine: "japanese",
    });
    await expect(resultNames(page)).toHaveText(["Chicken Teriyaki Bowl", "Vegetable Miso Ramen"]);

    await filters(page).getByText("Indian", { exact: true }).click();
    await expect(page).toHaveURL("/recipes?q=dinner&cuisines=indian%2Cjapanese");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "dinner",
      topK: 10,
      cuisines: ["indian", "japanese"],
    });
    await expect(resultNames(page)).toHaveCount(4);
  });

  test("removes one filter from its chip, and all of them with the clear button", async ({ page, api }) => {
    await page.goto("/recipes?q=chicken&not=italian&maxCook=45&minServings=4");
    await expect(resultNames(page).first()).toBeVisible();

    await page.getByRole("button", { name: /Cook 45 min or less/ }).click();
    await expect(page).toHaveURL("/recipes?q=chicken&not=italian&minServings=4");

    await filters(page).getByRole("button", { name: "Clear filters" }).click();
    await expect(page).toHaveURL("/recipes?q=chicken");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({ query: "chicken", topK: 10 });
    await expect(filters(page).getByRole("button", { name: "Clear filters" })).toBeDisabled();
  });

  test("restores a shared search from its address", async ({ page, api }) => {
    await page.goto("/recipes?q=noodles&cuisines=japanese,italian&maxCook=30&topK=5");

    await expect(page.getByRole("searchbox", { name: "Describe what you want to cook" })).toHaveValue("noodles");
    await expect(filters(page).getByRole("radio", { name: "Only these" })).toBeChecked();
    await expect(filters(page).getByRole("checkbox", { name: "Japanese" })).toBeChecked();
    await expect(filters(page).getByRole("checkbox", { name: "Italian" })).toBeChecked();
    await expect(filters(page).getByRole("checkbox", { name: "Mexican" })).not.toBeChecked();
    await expect(filters(page).getByLabel("Max cook time")).toHaveValue("30");
    await expect(filters(page).getByLabel("Results per page")).toHaveValue("5");
    expect(api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "noodles",
      topK: 5,
      cuisines: ["italian", "japanese"],
      maxCookTimeMinutes: 30,
    });
  });

  test("loads the next page of matches with the cursor", async ({ page, api }) => {
    await page.goto("/recipes?q=dinner&topK=5");
    await expect(resultNames(page)).toHaveCount(5);

    await page.getByRole("button", { name: "Show more matches" }).click();

    await expect(resultNames(page)).toHaveCount(10);
    expect(api.lastRequest("POST", "/recipes/search")?.body).toEqual({ query: "dinner", topK: 5, cursor: "5" });
  });

  test("goes back to the earlier search with the browser's back button", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew");
    await expect(page.getByRole("heading", { name: "Closest to “stew”" })).toBeVisible();
    const box = page.getByRole("searchbox", { name: "Describe what you want to cook" });
    await box.fill("salad");
    await box.press("Enter");
    await expect(page.getByRole("heading", { name: "Closest to “salad”" })).toBeVisible();

    await page.goBack();

    await expect(page.getByRole("heading", { name: "Closest to “stew”" })).toBeVisible();
    await expect(box).toHaveValue("stew");
  });

  test("goes back to the earlier search on a slow device", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew");
    await expect(page.getByRole("heading", { name: "Closest to “stew”" })).toBeVisible();
    await slowDevice(page);
    const box = page.getByRole("searchbox", { name: "Describe what you want to cook" });
    await box.fill("salad");
    await box.press("Enter");
    await expect(page.getByRole("heading", { name: "Closest to “salad”" })).toBeVisible();

    await page.goBack();

    await expect(page).toHaveURL("/recipes?q=stew");
    await expect(page.getByRole("heading", { name: "Closest to “stew”" })).toBeVisible();
    await expect(box).toHaveValue("stew");
  });

  test("keeps both filters when two changes arrive in one task", async ({ page, api }) => {
    await page.goto("/recipes?q=chicken&not=thai");
    await expect(resultNames(page).first()).toBeVisible();
    const boxes = await Promise.all(
      ["Italian", "Greek"].map((name) => filters(page).getByRole("checkbox", { name }).elementHandle()),
    );

    // No time passes between the two clicks, as when a busy page gets its
    // waiting taps back to back. The second change must build on the first.
    await page.evaluate((handles) => {
      for (const handle of handles) (handle as HTMLElement).click();
    }, boxes);

    await expect(page).toHaveURL("/recipes?q=chicken&not=greek%2Citalian%2Cthai");
    await expect.poll(() => api.lastRequest("POST", "/recipes/search")?.body).toEqual({
      query: "chicken",
      topK: 10,
      excludeCuisines: ["greek", "italian", "thai"],
    });
  });

  test("returns to the A to Z list", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew&maxCook=45");
    await page.getByRole("button", { name: "Back to A to Z" }).click();

    await expect(page.getByRole("heading", { name: "All recipes, A to Z" })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Describe what you want to cook" })).toHaveValue("");
  });

  test("explains an empty result and points at the filters", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=stew&cuisines=vietnamese");

    await expect(page.getByRole("heading", { name: "Nothing matched that craving" })).toBeVisible();
    await expect(page.getByText("The filters may be too narrow.", { exact: false })).toBeVisible();
  });

  test("opens a recipe from a result", async ({ page, api: _api }) => {
    await page.goto("/recipes?q=miso+ramen");
    await page.getByRole("link", { name: "Vegetable Miso Ramen" }).click();
    await expect(page).toHaveURL("/recipes/vegetable-miso-ramen");
  });

  test("offers a retry when the search fails", async ({ page }) => {
    await installMockApi(page, { failing: ["/recipes/search"] });
    await page.goto("/recipes?q=stew");

    await expect(page.getByRole("heading", { name: "The search did not finish" })).toBeVisible({ timeout: AFTER_RETRIES_MS });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
