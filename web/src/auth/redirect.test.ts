import { describe, expect, it } from "vitest";
import { nextPathFrom, safeNextPath, signInHref, signUpHref } from "./redirect";

describe("safeNextPath", () => {
  it.each(["/recipes/new", "/recipes/abc/edit", "/recipes?q=soup&maxCook=30", "/recipes/abc#comments-heading"])(
    "keeps the same-site path %s",
    (path) => {
      expect(safeNextPath(path)).toBe(path);
    },
  );

  it.each([
    null,
    "",
    "recipes/new",
    "https://evil.example/steal",
    "//evil.example/steal",
    "/\\evil.example",
    "javascript:alert(1)",
  ])("sends %s to the home page", (raw) => {
    expect(safeNextPath(raw)).toBe("/");
  });
});

describe("sign-in links", () => {
  it("carries the address to come back to", () => {
    expect(signInHref("/recipes/new")).toBe("/sign-in?next=%2Frecipes%2Fnew");
    expect(signUpHref("/me/recipes")).toBe("/sign-up?next=%2Fme%2Frecipes");
  });

  it("leaves the parameter out for the home page", () => {
    expect(signInHref()).toBe("/sign-in");
    expect(signInHref("/")).toBe("/sign-in");
  });

  it("drops an unsafe address", () => {
    expect(signInHref("https://evil.example")).toBe("/sign-in");
  });

  it("round-trips through the query string", () => {
    const href = signInHref("/recipes?q=smoky+chicken&not=italian");
    const params = new URLSearchParams(href.split("?")[1]);
    expect(nextPathFrom(params)).toBe("/recipes?q=smoky+chicken&not=italian");
  });
});
