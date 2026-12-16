import type { Locator, Page } from "@playwright/test";
import { OTHER_USER } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

const CARBONARA = "/recipes/spaghetti-carbonara";
const RATING_PATH = `${CARBONARA}/rating`;
const COMMENTS_PATH = `${CARBONARA}/comments`;
const ADA_TOKEN = "mock-id-token.user-ada";

const ratingPanel = (page: Page): Locator => page.getByRole("region", { name: "Rating" });
const commentsPanel = (page: Page): Locator => page.getByRole("region", { name: "Comments" });
/** The radio is visually hidden. A person clicks the star, which is its label. */
const star = (page: Page, name: string): Locator => ratingPanel(page).locator("label").filter({ hasText: name });
const toast = (page: Page, text: string): Locator => page.getByRole("status").filter({ hasText: text });

test.describe("rating a recipe", () => {
  test("gives the first rating, then changes it, and counts one rating", async ({ page, api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    await expect(ratingPanel(page).getByText("No ratings yet. The first one sets the average.")).toBeVisible();
    await expect(ratingPanel(page).getByRole("group", { name: "Rate this recipe" })).toBeVisible();

    await star(page, "4 stars").click();

    await expect(toast(page, "Rating saved")).toBeVisible();
    await expect(ratingPanel(page).getByRole("img", { name: "4.0 out of 5 stars" })).toBeVisible();
    await expect(ratingPanel(page).getByText("1 rating", { exact: true })).toBeVisible();
    await expect(ratingPanel(page).getByRole("group", { name: "Your rating" })).toBeVisible();
    await expect(ratingPanel(page).getByRole("radio", { name: "4 stars" })).toBeChecked();
    expect(api.lastRequest("PUT", RATING_PATH)).toMatchObject({ authorization: ADA_TOKEN, body: { rating: 4 } });

    await star(page, "5 stars").click();

    await expect(ratingPanel(page).getByRole("img", { name: "5.0 out of 5 stars" })).toBeVisible();
    await expect(ratingPanel(page).getByText("1 rating", { exact: true })).toBeVisible();
    expect(api.lastRequest("PUT", RATING_PATH)?.body).toEqual({ rating: 5 });
  });

  test("keeps the cook's rating after a reload", async ({ page, api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    await star(page, "3 stars").click();
    await expect(toast(page, "Rating saved")).toBeVisible();

    await page.reload();

    await expect(ratingPanel(page).getByRole("radio", { name: "3 stars" })).toBeChecked();
    await expect(ratingPanel(page).getByRole("img", { name: "3.0 out of 5 stars" })).toBeVisible();
    expect(api.lastRequest("GET", RATING_PATH)?.authorization).toBe(ADA_TOKEN);
  });

  test("works from the keyboard", async ({ page, api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    await ratingPanel(page).getByRole("radio", { name: "1 star" }).focus();

    await page.keyboard.press("ArrowRight");

    await expect(ratingPanel(page).getByRole("radio", { name: "2 stars" })).toBeChecked();
    await expect.poll(() => api.lastRequest("PUT", RATING_PATH)?.body).toEqual({ rating: 2 });
  });

  test("shows the new average on the recipe's tile", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    await star(page, "5 stars").click();
    await expect(toast(page, "Rating saved")).toBeVisible();

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Recipes", exact: true }).click();

    await expect(page).toHaveURL("/recipes");
    const tile = page.getByRole("listitem").filter({ hasText: "Spaghetti Carbonara" });
    await expect(tile).toContainText("5.0 out of 5, (1 rating)");
    // A recipe that no one has rated says nothing about ratings on its tile.
    await expect(page.getByRole("listitem").filter({ hasText: "Greek Salad" })).not.toContainText("rating");
  });

  test("asks a visitor to sign in, and brings the visitor back to the rating", async ({ page, api }) => {
    await page.goto(CARBONARA);
    await expect(ratingPanel(page).getByRole("radio")).toHaveCount(0);

    await ratingPanel(page).getByRole("link", { name: "Sign in" }).click();

    await expect(page).toHaveURL("/sign-in?next=%2Frecipes%2Fspaghetti-carbonara%23rating-heading");
    expect(api.lastRequest("GET", RATING_PATH)).toBeUndefined();
  });
});

test.describe("comments", () => {
  test("posts a comment, which goes to the top of the list", async ({ page, api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    const comments = commentsPanel(page).getByRole("article");
    await expect(comments).toHaveCount(2);
    const post = commentsPanel(page).getByRole("button", { name: "Post comment" });
    await expect(post).toBeDisabled();

    await page.getByLabel("Add a comment").fill("  Made it for six. Doubled the pepper.  ");
    await post.click();

    await expect(toast(page, "Comment posted")).toBeVisible();
    await expect(comments).toHaveCount(3);
    await expect(comments.first()).toContainText("Ada Okafor");
    await expect(comments.first()).toContainText("Made it for six. Doubled the pepper.");
    await expect(page.getByLabel("Add a comment")).toHaveValue("");
    expect(api.lastRequest("POST", COMMENTS_PATH)).toMatchObject({
      authorization: ADA_TOKEN,
      body: { body: "Made it for six. Doubled the pepper." },
    });
  });

  test("lets the author delete a comment, after a confirmation", async ({ page, api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    const comments = commentsPanel(page).getByRole("article");
    await expect(comments).toHaveCount(2);

    // Ada wrote one of the two comments. Only that one has a delete button.
    const deleteButtons = commentsPanel(page).getByRole("button", { name: /^Delete your comment/ });
    await expect(deleteButtons).toHaveCount(1);
    await deleteButtons.click();
    const dialog = page.getByRole("dialog", { name: "Delete this comment?" });
    await dialog.getByRole("button", { name: "Delete comment" }).click();

    await expect(toast(page, "Comment deleted")).toBeVisible();
    await expect(comments).toHaveCount(1);
    await expect(comments.first()).toContainText("Ben Ruiz");
    expect(api.lastRequest("DELETE", `${COMMENTS_PATH}/comment-1`)?.authorization).toBe(ADA_TOKEN);
  });

  test("gives another cook the delete button for that cook's comment only", async ({ page, api: _api }) => {
    await signInAs(page, OTHER_USER);
    await page.goto(CARBONARA);
    const comments = commentsPanel(page).getByRole("article");
    await expect(comments).toHaveCount(2);

    await expect(comments.filter({ hasText: "Ben Ruiz" }).getByRole("button", { name: /^Delete your comment/ })).toBeVisible();
    await expect(comments.filter({ hasText: "Ada Okafor" }).getByRole("button")).toHaveCount(0);
  });

  test("shows the comments to a visitor, with no form", async ({ page, api }) => {
    await page.goto(CARBONARA);

    await expect(commentsPanel(page).getByRole("article")).toHaveCount(2);
    await expect(page.getByLabel("Add a comment")).toBeHidden();
    await expect(commentsPanel(page).getByRole("button", { name: /^Delete your comment/ })).toHaveCount(0);
    expect(api.lastRequest("GET", COMMENTS_PATH)?.authorization).toBeNull();

    await commentsPanel(page).getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL("/sign-in?next=%2Frecipes%2Fspaghetti-carbonara%23comments-heading");
  });

  test("invites the first comment on a recipe that has none", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto("/recipes/greek-salad");
    await expect(commentsPanel(page).getByText("No comments yet. Cook it, then be the first to say how it went.")).toBeVisible();
  });
});
