import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The amber rule (web/DESIGN.md): the `lamp` button is the one main action of
 * a screen. This test lists every place that has one. A new amber button
 * fails here first, so the choice is made on purpose and not by habit.
 */
const SRC_DIR = path.resolve(process.cwd(), "src");
const SOURCE_FILE = /\.tsx?$/;
const TEST_FILE = /\.test\.tsx?$/;

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) ? [full] : [];
  });

const countsOf = (pattern: RegExp): Record<string, number> =>
  Object.fromEntries(
    sourceFiles(SRC_DIR)
      .map((file) => [path.relative(SRC_DIR, file), readFileSync(file, "utf8").match(pattern)?.length ?? 0] as const)
      .filter(([, count]) => count > 0),
  );

describe("the amber accent", () => {
  it("marks one main action on each screen, and nothing else", () => {
    expect(countsOf(/variant="lamp"/g)).toEqual({
      // One page each: sign in, sign up, confirm, request a reset, set a new password.
      "pages/AuthPages.tsx": 5,
      // The form's submit: "Publish recipe" or "Save changes".
      "components/RecipeForm.tsx": 1,
      "pages/MyRecipesPage.tsx": 1,
      // "Start cooking".
      "pages/RecipeDetailPage.tsx": 1,
      // "Search".
      "pages/RecipesPage.tsx": 1,
    });
  });

  it("is a fill in four more places only: the variant, the hero's submit, the brand mark, the skip link", () => {
    expect(countsOf(/(?<![\w:-])bg-lamp(?![\w-])/g)).toEqual({
      "components/Button.tsx": 1,
      "components/CravingSearch.tsx": 1,
      "components/Wordmark.tsx": 1,
    });
    expect(countsOf(/focus-visible:bg-lamp(?![\w-])/g)).toEqual({ "components/Shell.tsx": 1 });
  });
});
