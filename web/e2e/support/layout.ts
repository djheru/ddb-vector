import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const MAX_REPORTED = 8;
/**
 * The time limit of a test is for one page. A sweep loads many pages in one
 * test, and on a build machine with 2 CPUs a sweep of 7 pages in Firefox ran
 * past that limit. So the limit of a sweep grows with its number of pages.
 */
const PAGE_BUDGET_MS = 15_000;

/**
 * Empty when the page fits its viewport. Otherwise the first line states the
 * two widths, and the other lines name elements that reach past the right edge.
 */
export const sidewaysOverflow = (page: Page): Promise<string[]> =>
  page.evaluate((maxReported) => {
    const limit = document.documentElement.clientWidth;
    const actual = document.documentElement.scrollWidth;
    if (actual <= limit) return [];
    const offenders = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > limit + 1)
      .slice(0, maxReported)
      .map((element) => {
        const right = Math.round(element.getBoundingClientRect().right);
        return `<${element.tagName.toLowerCase()} class="${element.getAttribute("class") ?? ""}"> right=${right}`;
      });
    return [`The document is ${actual} px wide in a ${limit} px viewport.`, ...offenders];
  }, MAX_REPORTED);

/** Gives the running test the time for `pages` page loads. It never lowers the limit. */
export const giveSweepTime = (pages: number): void => {
  test.setTimeout(Math.max(test.info().timeout, pages * PAGE_BUDGET_MS));
};

/**
 * Loads each route and checks that the page fits its viewport. A route that
 * does not fit fails the test at the end, so one run names every such route.
 */
export const expectNoSidewaysScroll = async (
  page: Page,
  routes: readonly string[],
  where = "",
): Promise<void> => {
  giveSweepTime(routes.length);
  for (const route of routes) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    expect.soft(await sidewaysOverflow(page), `${route}${where}`).toEqual([]);
  }
};
