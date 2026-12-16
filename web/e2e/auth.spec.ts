import type { Page } from "@playwright/test";
import { MOCK_ACCOUNTS_KEY, MOCK_CONFIRMATION_CODE } from "../src/auth/mockAuthClient";
import type { MockAccount } from "../src/auth/mockAuthClient";
import { TEST_USER } from "./support/recipes";
import { expect, signInAs, test } from "./support/test";

const PASSWORD = "Simmer!2026";

/** Puts a confirmed account in the mock user directory. Nobody is signed in. */
const seedAccount = async (page: Page): Promise<void> => {
  const account: MockAccount = { ...TEST_USER, password: PASSWORD, confirmed: true };
  await page.addInitScript(
    ([key, value]) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
    },
    [MOCK_ACCOUNTS_KEY, JSON.stringify([account])] as const,
  );
};

test.describe("the sign-in gate", () => {
  for (const route of ["/recipes/new", "/me/recipes", "/recipes/spaghetti-carbonara/edit"]) {
    test(`${route} sends a visitor to sign-in`, async ({ page, api }) => {
      await page.goto(route);

      await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(route)}`);
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
      // The gate works in the browser. No protected request leaves it.
      expect(api.requests.filter((request) => request.authorization !== null)).toEqual([]);
      expect(api.lastRequest("GET", "/me/recipes")).toBeUndefined();
    });
  }

  test("signs in and returns to the page that was asked for", async ({ page, api }) => {
    await seedAccount(page);
    await page.goto("/me/recipes");
    await expect(page).toHaveURL("/sign-in?next=%2Fme%2Frecipes");

    await page.getByLabel("Email").fill("  Ada@Example.com ");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL("/me/recipes");
    await expect(page.getByRole("heading", { level: 1, name: "My recipes" })).toBeVisible();
    await expect(page.getByText("Ada Okafor").first()).toBeVisible();
    // The ID token goes in the Authorization header as it is, with no "Bearer".
    await expect.poll(() => api.lastRequest("GET", "/me/recipes")?.authorization).toBe("mock-id-token.user-ada");
  });

  test("refuses a wrong password and keeps the visitor on the form", async ({ page, api: _api }) => {
    await seedAccount(page);
    await page.goto("/sign-in?next=%2Frecipes%2Fnew");

    await page.getByLabel("Email").fill(TEST_USER.email);
    await page.getByLabel("Password", { exact: true }).fill("Not-the-one1!");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByRole("alert")).toHaveText("That email and password do not match an account.");
    await expect(page).toHaveURL("/sign-in?next=%2Frecipes%2Fnew");
  });

  test("does not follow a return address on another site", async ({ page, api: _api }) => {
    await seedAccount(page);
    await page.goto("/sign-in?next=https%3A%2F%2Fexample.com%2Fphish");

    await page.getByLabel("Email").fill(TEST_USER.email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL("/");
  });
});

test.describe("a new account", () => {
  test("signs up, confirms the email, signs in, and lands on the page that was asked for", async ({ page, api: _api }) => {
    await page.goto("/recipes/new");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL("/sign-up?next=%2Frecipes%2Fnew");

    await page.getByLabel("Display name").fill("Cleo Marsh");
    await page.getByLabel("Email").fill("Cleo@Example.com");
    const password = page.getByLabel("Password", { exact: true });
    await password.fill("simmer");
    const rules = page.getByRole("list", { name: "Password rules" });
    await expect(rules.getByRole("listitem").filter({ hasText: "(not met yet)" })).not.toHaveCount(0);
    await password.fill(PASSWORD);
    await expect(rules.getByRole("listitem").filter({ hasText: "(not met yet)" })).toHaveCount(0);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/confirm?email=cleo%40example.com&next=%2Frecipes%2Fnew");
    await page.getByLabel("Confirmation code").fill("000000");
    await page.getByRole("button", { name: "Confirm email" }).click();
    await expect(page.getByRole("alert")).toHaveText("That code is not correct. Check the newest email and try again.");

    await page.getByLabel("Confirmation code").fill(MOCK_CONFIRMATION_CODE);
    await page.getByRole("button", { name: "Confirm email" }).click();

    await expect(page).toHaveURL("/sign-in?email=cleo%40example.com&next=%2Frecipes%2Fnew");
    await expect(page.getByText("Email confirmed. Sign in to start cooking.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue("cleo@example.com");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL("/recipes/new");
    await expect(page.getByRole("heading", { level: 1, name: "Add a recipe" })).toBeVisible();
    await expect(page.getByText("Cleo Marsh").first()).toBeVisible();
  });

  test("rejects a weak password before any account is made", async ({ page, api: _api }) => {
    await page.goto("/sign-up");
    await page.getByLabel("Display name").fill("Cleo Marsh");
    await page.getByLabel("Email").fill("cleo@example.com");
    await page.getByLabel("Password", { exact: true }).fill("simmer");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/sign-up");
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("aria-invalid", "true");
  });

  test("shows and hides the password on request", async ({ page, api: _api }) => {
    await page.goto("/sign-in");
    const password = page.getByLabel("Password", { exact: true });
    await password.fill(PASSWORD);
    await expect(password).toHaveAttribute("type", "password");

    await page.getByRole("button", { name: "Show password" }).click();

    await expect(password).toHaveAttribute("type", "text");
  });
});

test.describe("a forgotten password", () => {
  test("sets a new password with the emailed code", async ({ page, api: _api }) => {
    await seedAccount(page);
    await page.goto("/sign-in");
    await page.getByRole("link", { name: "Forgot your password?" }).click();
    // The sign-in form also has an "Email" field. Wait for the new page first.
    await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();

    await page.getByLabel("Email").fill(TEST_USER.email);
    await page.getByRole("button", { name: "Send the code" }).click();
    await page.getByLabel("Code from the email").fill(MOCK_CONFIRMATION_CODE);
    await page.getByLabel("New password", { exact: true }).fill("Braise#2027");
    await page.getByRole("button", { name: "Change password" }).click();

    await expect(page.getByText("Password changed. Sign in with the new one.")).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill("Braise#2027");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });
});

test.describe("signing out", () => {
  test("ends the session, and the gate closes again", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto("/credits");
    await expect(page.getByText("Ada Okafor")).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("link", { name: "Create account" })).toBeVisible();
    await page.goto("/recipes/new");
    await expect(page).toHaveURL("/sign-in?next=%2Frecipes%2Fnew");
  });
});
