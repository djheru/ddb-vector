import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HOME_TITLE, usePageTitle } from "./usePageTitle";

const Page = ({ title }: { readonly title: string | null }) => {
  usePageTitle(title);
  return null;
};

describe("usePageTitle", () => {
  it("puts the name of the site after the title of a page", () => {
    render(<Page title="Recipes" />);
    expect(document.title).toBe("Recipes | Previa");
  });

  it("gives the home page the title that says what the site does", () => {
    render(<Page title={null} />);
    expect(document.title).toBe("Previa - recipes for what you are craving");
  });

  // The browser shows the title of index.html until the application starts.
  it("has the same home title as index.html, so the tab does not change on load", () => {
    const html = readFileSync(path.resolve(process.cwd(), "index.html"), "utf8");
    expect(html).toContain(`<title>${HOME_TITLE}</title>`);
  });
});
