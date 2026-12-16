import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import { PHOTO_CREDITS } from "./lib/photoCredits";
import { ADA, createFakeApi, currentLocation, recipeFixture, renderWithApp, resultFixture } from "./test/utils";
import type { FakeApi } from "./test/utils";

/** An API that answers every public read, so a whole page can render. */
const publicApi = (): FakeApi => {
  const api = createFakeApi();
  api.listRecipes.mockResolvedValue({ items: [recipeFixture()] });
  api.searchRecipes.mockResolvedValue({ query: "an easy weeknight dinner", results: [resultFixture()] });
  api.getRecipe.mockResolvedValue(recipeFixture());
  api.listComments.mockResolvedValue({ items: [] });
  return api;
};

describe("the home page", () => {
  it("has one main heading, the craving form, the shelves, and the index", async () => {
    const api = publicApi();
    renderWithApp(<App />, { api, route: "/" });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Tonight I’m craving");
    expect(screen.getByRole("heading", { name: "Weeknight dinners for four" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bowls for a cold night" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cook by kitchen" })).toBeInTheDocument();
    const index = screen.getByRole("region", { name: "The whole catalog, A to Z" });
    expect(await within(index).findByRole("link", { name: /Spaghetti Carbonara/ })).toHaveAttribute(
      "href",
      "/recipes/carbonara",
    );
  });

  it("fills each shelf with a fixed search, and the first shelf asks for four servings", async () => {
    const api = publicApi();
    renderWithApp(<App />, { api, route: "/" });

    await waitFor(() => expect(api.searchRecipes).toHaveBeenCalledTimes(2));
    expect(api.searchRecipes).toHaveBeenCalledWith({ query: "an easy weeknight dinner", minServings: 4, topK: 5 });
    expect(api.searchRecipes).toHaveBeenCalledWith({ query: "a warming stew, curry, or soup", topK: 5 });
  });

  it("links a kitchen to a search that is limited to its cuisine", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/" });
    const kitchens = screen.getByRole("region", { name: "Cook by kitchen" });
    expect(within(kitchens).getByRole("link", { name: "Thai" })).toHaveAttribute(
      "href",
      "/recipes?q=thai+cooking&cuisines=thai",
    );
  });

  it("says so when a shelf does not load, and keeps the page", async () => {
    const api = publicApi();
    api.searchRecipes.mockRejectedValue(new Error("offline"));
    renderWithApp(<App />, { api, route: "/" });

    await waitFor(() => expect(screen.getAllByText(/This shelf did not load\./)).toHaveLength(2));
    expect(screen.getByRole("heading", { name: "Cook by kitchen" })).toBeInTheDocument();
  });
});

describe("the shell", () => {
  it("has the landmarks, a skip link, and the main navigation", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/credits" });

    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Home",
      "Recipes",
      "My recipes",
      "Add a recipe",
    ]);
  });

  it("marks the current page in the navigation", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/recipes" });
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Recipes" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("offers sign-in and sign-up, with a way back to this page, to a visitor", async () => {
    renderWithApp(<App />, { api: publicApi(), route: "/recipes/carbonara" });
    expect(await screen.findByRole("link", { name: "Create account" })).toHaveAttribute(
      "href",
      "/sign-up?next=%2Frecipes%2Fcarbonara",
    );
    expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute(
      "href",
      "/sign-in?next=%2Frecipes%2Fcarbonara",
    );
  });

  it("shows the cook's name and signs out to the home page", async () => {
    const { auth } = renderWithApp(<App />, { api: publicApi(), route: "/credits", user: ADA });
    expect(await screen.findByText("Ada Okafor")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create account" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(currentLocation()).toBe("/"));
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(await screen.findByRole("link", { name: "Create account" })).toBeInTheDocument();
  });

  it("sends the top bar search to the results page", async () => {
    renderWithApp(<App />, { api: publicApi(), route: "/credits" });
    const box = screen.getByRole("searchbox", { name: "Describe what you want to cook" });

    await userEvent.type(box, "  a bright salad {Enter}");

    expect(currentLocation()).toBe("/recipes?q=a+bright+salad");
  });

  it("leaves the top bar search off the pages that have a search field of their own", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/recipes" });
    const boxes = screen.getAllByRole("searchbox", { name: "Describe what you want to cook" });
    expect(boxes.map((box) => box.id)).toEqual(["recipe-search"]);
  });

  it("opens the menu drawer with the same navigation", async () => {
    renderWithApp(<App />, { api: publicApi(), route: "/credits" });

    await userEvent.click(screen.getByRole("button", { name: "Open menu" }));

    const drawer = screen.getByRole("dialog", { name: "Menu" });
    expect(within(drawer).getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole("button", { name: "Close menu" }));
    expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
  });
});

describe("pages for signed-in cooks", () => {
  it.each(["/recipes/new", "/me/recipes", "/recipes/carbonara/edit"])(
    "send a visitor from %s to sign-in, and remember the page",
    async (route) => {
      renderWithApp(<App />, { api: publicApi(), route });
      await waitFor(() =>
        expect(currentLocation()).toBe(`/sign-in?next=${encodeURIComponent(route)}`),
      );
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/sign in/i);
    },
  );

  it("open for a signed-in cook", async () => {
    renderWithApp(<App />, { api: publicApi(), route: "/recipes/new", user: ADA });
    expect(await screen.findByRole("button", { name: "Publish recipe" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes/new");
  });
});

describe("static pages", () => {
  it("credits every photographer, with a link to the source", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/credits" });

    expect(screen.getByRole("heading", { level: 1, name: "Photo credits" })).toBeInTheDocument();
    const credits = within(screen.getByRole("main")).getAllByRole("listitem");
    expect(credits).toHaveLength(PHOTO_CREDITS.length);
    const [first] = PHOTO_CREDITS;
    if (!first) throw new Error("The credits list is empty");
    expect(within(screen.getByRole("main")).getAllByText(`Photo by ${first.photographer}`).length).toBeGreaterThan(0);
    for (const link of within(screen.getByRole("main")).getAllByRole("link")) {
      expect(link).toHaveAttribute("href", expect.stringMatching(/^https:\/\//));
      expect(link).toHaveAttribute("rel", "noreferrer");
    }
  });

  it("links the credits from the footer", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/" });
    const footer = screen.getByRole("navigation", { name: "Footer" });
    expect(within(footer).getByRole("link", { name: "Photo credits" })).toHaveAttribute("href", "/credits");
  });

  it("explains an unknown address and offers two ways on", () => {
    renderWithApp(<App />, { api: publicApi(), route: "/no/such/page" });
    expect(screen.getByRole("heading", { level: 1, name: "This page is not on the menu" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
  });
});
