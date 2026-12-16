import { test as base, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { MOCK_SESSION_KEY } from "../../src/auth/mockAuthClient";
import { installMockApi } from "./mockApi";
import type { MockApi } from "./mockApi";
import { TEST_USER } from "./recipes";

interface Fixtures {
  /** The mocked API. Every test gets fresh seed data. */
  readonly api: MockApi;
}

export const test = base.extend<Fixtures>({
  api: async ({ page }, use) => {
    await use(await installMockApi(page));
  },
});

export { expect };

/** Starts the page already signed in. Call it before the first `page.goto`. */
export const signInAs = async (
  page: Page,
  user: { userId: string; name: string; email: string } = TEST_USER,
): Promise<void> => {
  await page.addInitScript(
    ([key, value]) => {
      // A spec that signs out must stay signed out after a reload.
      if (window.sessionStorage.getItem("mise.e2e.seeded") === null) {
        window.localStorage.setItem(key, value);
        window.sessionStorage.setItem("mise.e2e.seeded", "1");
      }
    },
    [MOCK_SESSION_KEY, JSON.stringify(user)] as const,
  );
};
