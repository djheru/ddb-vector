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
      if (window.sessionStorage.getItem("previa.e2e.seeded") === null) {
        window.localStorage.setItem(key, value);
        window.sessionStorage.setItem("previa.e2e.seeded", "1");
      }
    },
    [MOCK_SESSION_KEY, JSON.stringify(user)] as const,
  );
};

const SLOW_DEVICE_CPU_RATE = 6;

/**
 * Slows the page's CPU, as a low-end phone or a busy build machine does. A race
 * between two updates shows on a slow device and hides on a fast one. Call it
 * after the first `page.goto`. Chromium only.
 */
export const slowDevice = async (page: Page): Promise<void> => {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: SLOW_DEVICE_CPU_RATE });
};
