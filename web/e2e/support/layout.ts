import type { Page } from "@playwright/test";

const MAX_REPORTED = 8;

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
