import type { Page } from "@playwright/test";
import { expect, signInAs, test } from "./support/test";

const CARBONARA = "/recipes/spaghetti-carbonara";
const COOK = `${CARBONARA}?cook=1`;

interface WakeLockLog {
  requests: string[];
  released: number;
}

declare global {
  interface Window {
    __wakeLock?: WakeLockLog;
  }
}

/**
 * Gives the page a Screen Wake Lock API that records its calls. A headless
 * browser may refuse the real one, and a spec must not depend on that.
 */
const recordWakeLock = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const log: WakeLockLog = { requests: [], released: 0 };
    window.__wakeLock = log;
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (type: string) => {
          log.requests.push(type);
          const sentinel = Object.assign(new EventTarget(), {
            type,
            onrelease: null,
            released: false,
            release: async (): Promise<void> => {
              if (sentinel.released) return;
              sentinel.released = true;
              log.released += 1;
              sentinel.dispatchEvent(new Event("release"));
            },
          });
          return sentinel;
        },
      },
    });
  });
};

const removeWakeLock = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, "wakeLock");
    Reflect.deleteProperty(navigator, "wakeLock");
  });
};

const wakeLockLog = (page: Page): Promise<WakeLockLog | undefined> => page.evaluate(() => window.__wakeLock);

const fontSizeOf = (page: Page): Promise<number> =>
  page
    .getByRole("region", { name: "Method" })
    .getByRole("listitem")
    .first()
    .locator("p")
    .evaluate((step) => Number.parseFloat(getComputedStyle(step).fontSize));

test.describe("cook mode", () => {
  test("opens from the one amber action of the recipe, with the recipe only", async ({ page, api: _api }) => {
    await signInAs(page);
    await page.goto(CARBONARA);
    await expect(page.getByRole("region", { name: "Comments" })).toBeVisible();
    const fullRecipeSize = await fontSizeOf(page);

    await page.getByRole("link", { name: "Start cooking" }).click();

    await expect(page).toHaveURL(COOK);
    const name = page.getByRole("heading", { level: 1, name: "Spaghetti Carbonara" });
    await expect(name).toBeVisible();
    // The link that had the focus is gone. The focus goes to the name of the recipe.
    await expect(name).toBeFocused();
    await expect(page.getByText("Cook mode", { exact: true })).toBeVisible();
    await expect(page.getByText("Prep 10 min, cook 20 min, serves 4.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("checkbox")).toHaveCount(4);
    await expect(page.getByRole("region", { name: "Method" }).getByRole("listitem")).toHaveCount(4);
    expect(await fontSizeOf(page)).toBeGreaterThan(fullRecipeSize);

    await expect(page.getByRole("region", { name: "Comments" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Rating" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Start cooking" })).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("keeps the ticks and the mode after a reload", async ({ page, api: _api }) => {
    await page.goto(COOK);
    const ingredients = page.getByRole("region", { name: "Ingredients" });
    await ingredients.getByRole("checkbox").nth(1).check();
    await ingredients.getByRole("checkbox").nth(3).check();
    await expect(page).toHaveURL(`${COOK}&have=1.3`);

    await page.reload();

    await expect(page.getByText("Cook mode", { exact: true })).toBeVisible();
    await expect(ingredients.getByRole("checkbox").nth(1)).toBeChecked();
    await expect(ingredients.getByRole("checkbox").nth(3)).toBeChecked();
    await expect(ingredients.getByText("2 of 4 set out")).toBeVisible();
  });

  test("goes back to the full recipe with the ticks that were made in cook mode", async ({ page, api: _api }) => {
    await page.goto(COOK);
    await page.getByRole("region", { name: "Ingredients" }).getByRole("checkbox").nth(0).check();

    await page.getByRole("link", { name: "Leave cook mode" }).click();

    await expect(page).toHaveURL(`${CARBONARA}?have=0`);
    await expect(page.getByRole("link", { name: "Start cooking" })).toBeFocused();
    await expect(page.getByRole("region", { name: "Comments" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("checkbox").nth(0)).toBeChecked();
  });

  test("ends with the Back button of the browser", async ({ page, api: _api }) => {
    await page.goto(CARBONARA);
    await page.getByRole("link", { name: "Start cooking" }).click();
    await expect(page).toHaveURL(COOK);

    await page.goBack();

    await expect(page).toHaveURL(CARBONARA);
    await expect(page.getByRole("link", { name: "Start cooking" })).toBeVisible();
  });

  test("keeps the screen on, and lets it turn off again after cook mode", async ({ page, api: _api }) => {
    await recordWakeLock(page);
    await page.goto(CARBONARA);
    await expect(page.getByRole("link", { name: "Start cooking" })).toBeVisible();
    expect((await wakeLockLog(page))?.requests).toEqual([]);

    await page.getByRole("link", { name: "Start cooking" }).click();

    await expect(page.getByText("The screen stays on.")).toBeVisible();
    expect((await wakeLockLog(page))?.requests).toEqual(["screen"]);

    await page.getByRole("link", { name: "Leave cook mode" }).click();

    await expect.poll(async () => (await wakeLockLog(page))?.released).toBe(1);
  });

  test("says so when the browser cannot keep the screen on", async ({ page, api: _api }) => {
    await removeWakeLock(page);
    await page.goto(COOK);
    await expect(page.getByText("This browser cannot keep the screen on.")).toBeVisible();
  });
});
