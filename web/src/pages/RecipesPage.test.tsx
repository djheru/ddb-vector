import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, useNavigate } from "react-router";
import { describe, expect, it } from "vitest";
import { createApiError } from "../api/errors";
import type { Recipe, SearchResponse } from "../api/types";
import {
  createFakeApi,
  currentLocation,
  recipeFixture,
  renderWithApp,
  resultFixture,
} from "../test/utils";
import type { FakeApi } from "../test/utils";
import { stubViewport } from "../test/viewport";
import { groupByInitial, LETTER_HEADINGS_MIN_RECIPES, RecipesPage } from "./RecipesPage";

const named = (name: string, overrides: Partial<Recipe> = {}): Recipe =>
  recipeFixture({ recipeId: name.toLowerCase().replace(/\s+/g, "-"), name, ...overrides });

const CATALOG = [named("Butter Chicken", { cuisine: "indian" }), named("Chana Masala"), named("Chicken Tinga Tacos")];

const CUISINES = {
  items: [
    { cuisine: "indian", count: 2 },
    { cuisine: "mexican", count: 1 },
    { cuisine: "thai", count: 2 },
  ],
};

const searchOf = (overrides: Partial<SearchResponse> = {}): SearchResponse => ({
  query: "soup",
  results: [
    resultFixture({ recipeId: "ramen", name: "Vegetable Miso Ramen", cuisine: "japanese", similarity: 0.4 }),
    resultFixture({ recipeId: "stew", name: "Spicy Chicken Stew", cuisine: "mexican", similarity: 0.31 }),
    resultFixture({ recipeId: "salad", name: "Greek Salad", cuisine: "greek", similarity: 0.2 }),
  ],
  ...overrides,
});

/** The browser's back button, for a router that keeps its history in memory. */
const BackButton = () => {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      Browser back
    </button>
  );
};

/** The cuisine counts do not load here, so the panel offers the usual cuisines by name. */
const apiWith = (): FakeApi => {
  const api = createFakeApi();
  api.listRecipes.mockResolvedValue({ items: CATALOG });
  api.searchRecipes.mockResolvedValue(searchOf());
  return api;
};

const apiWithCuisines = (): FakeApi => {
  const api = apiWith();
  api.listCuisines.mockResolvedValue(CUISINES);
  return api;
};

const tileNames = (level: 2 | 3): string[] =>
  screen
    .getAllByRole("article")
    .map((tile) => within(tile).getByRole("heading", { level }).textContent ?? "");

describe("groupByInitial", () => {
  it("groups neighbors that share a first letter", () => {
    const groups = groupByInitial([named("Butter Chicken"), named("Chana Masala"), named("Chicken Tinga")]);
    expect(groups.map(({ letter, recipes }) => [letter, recipes.length])).toEqual([
      ["B", 1],
      ["C", 2],
    ]);
  });

  it("ignores case and leading spaces", () => {
    expect(groupByInitial([named("apple pie"), named(" Avocado toast")]).map((group) => group.letter)).toEqual(["A"]);
  });

  it("puts names that start with a digit or a symbol under one sign", () => {
    expect(groupByInitial([named("3-bean chili"), named("Élan tart")]).map((group) => group.letter)).toEqual(["#"]);
  });

  it("returns no group for an empty list", () => {
    expect(groupByInitial([])).toEqual([]);
  });
});

describe("the A to Z list", () => {
  it("shows the catalog in the order the API returns it, under one page heading", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });

    expect(await screen.findByRole("heading", { level: 1, name: "All recipes, A to Z" })).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Butter Chicken" });
    expect(tileNames(2)).toEqual(["Butter Chicken", "Chana Masala", "Chicken Tinga Tacos"]);
    expect(screen.getByText("3 recipes shown.")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(api.listRecipes).toHaveBeenCalledExactlyOnceWith({ pageSize: 24 });
    expect(api.searchRecipes).not.toHaveBeenCalled();
  });

  it("loads the next page with the cursor", async () => {
    const api = apiWith();
    api.listRecipes.mockResolvedValueOnce({ items: CATALOG, nextCursor: "page-2" });
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    expect(await screen.findByText("3 recipes shown. More are available.")).toBeInTheDocument();
    api.listRecipes.mockResolvedValueOnce({ items: [named("Greek Salad")] });

    await userEvent.click(screen.getByRole("button", { name: "Show more recipes" }));

    expect(await screen.findByRole("heading", { name: "Greek Salad" })).toBeInTheDocument();
    expect(api.listRecipes).toHaveBeenLastCalledWith({ pageSize: 24, cursor: "page-2" });
    expect(screen.queryByRole("button", { name: "Show more recipes" })).not.toBeInTheDocument();
  });

  it("changes the page size and keeps it in the address", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });

    await userEvent.selectOptions(screen.getByLabelText("Per page"), "12");

    await waitFor(() => expect(api.listRecipes).toHaveBeenLastCalledWith({ pageSize: 12 }));
    expect(currentLocation()).toBe("/recipes?pageSize=12");
  });

  it("reads the page size from the address and ignores a value the API rejects", async () => {
    const api = apiWith();
    const first = renderWithApp(<RecipesPage />, { api, route: "/recipes?pageSize=48" });
    await waitFor(() => expect(api.listRecipes).toHaveBeenCalledWith({ pageSize: 48 }));
    first.unmount();

    const second = apiWith();
    renderWithApp(<RecipesPage />, { api: second, route: "/recipes?pageSize=500" });
    await waitFor(() => expect(second.listRecipes).toHaveBeenCalledWith({ pageSize: 24 }));
  });

  it("invites the first recipe when the catalog is empty", async () => {
    const api = apiWith();
    api.listRecipes.mockResolvedValue({ items: [] });
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    expect(await screen.findByRole("heading", { name: "The catalog is empty" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add the first recipe" })).toHaveAttribute("href", "/recipes/new");
  });

  it("offers a retry when the catalog does not load", async () => {
    const api = apiWith();
    api.listRecipes.mockRejectedValueOnce(createApiError("network", 0, "offline"));
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    expect(await screen.findByRole("heading", { name: "The catalog did not load" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Butter Chicken" })).toBeInTheDocument();
  });
});

describe("letters in the A to Z list", () => {
  const many = (count: number): Recipe[] =>
    Array.from({ length: count }, (_, index) =>
      named(`${index < count / 2 ? "Apple" : "Barley"} dish ${String(index).padStart(2, "0")}`),
    );

  it("shows no letter for a short list: a letter for each recipe or two is noise", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });

    expect(screen.queryByRole("heading", { name: "B" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+ recipes?$/)).not.toBeInTheDocument();
  });

  it("opens each first letter with a heading when the list is long", async () => {
    const api = apiWith();
    api.listRecipes.mockResolvedValue({ items: many(LETTER_HEADINGS_MIN_RECIPES) });
    renderWithApp(<RecipesPage />, { api, route: "/recipes?pageSize=48" });

    await screen.findByRole("heading", { level: 2, name: "A" });
    const list = screen.getByRole("region", { name: "All recipes, A to Z" });
    const letters = within(list).getAllByRole("heading", { level: 2 });
    expect(letters.map((heading) => heading.textContent)).toEqual(["A", "B"]);
    // A recipe is one level below its letter.
    expect(tileNames(3)).toHaveLength(LETTER_HEADINGS_MIN_RECIPES);
    const groupA = screen.getByRole("region", { name: "A" });
    expect(within(groupA).getAllByRole("article")).toHaveLength(LETTER_HEADINGS_MIN_RECIPES / 2);
    expect(within(groupA).getByText(`${LETTER_HEADINGS_MIN_RECIPES / 2} recipes`)).toBeInTheDocument();
  });
});

describe("filters with no search words", () => {
  it("narrows the A to Z list, and runs no search", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?cuisines=thai&maxPrep=20&maxCook=30&minServings=2" });

    expect(await screen.findByRole("heading", { level: 1, name: "Thai recipes, A to Z" })).toBeInTheDocument();
    expect(api.listRecipes).toHaveBeenCalledExactlyOnceWith({
      pageSize: 24,
      cuisines: ["thai"],
      maxPrepTimeMinutes: 20,
      maxCookTimeMinutes: 30,
      minServings: 2,
    });
    expect(api.searchRecipes).not.toHaveBeenCalled();
  });

  it("sends an exclude list with its mode", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?not=italian,french" });

    expect(await screen.findByRole("heading", { level: 1, name: "Filtered recipes, A to Z" })).toBeInTheDocument();
    expect(api.listRecipes).toHaveBeenCalledExactlyOnceWith({
      pageSize: 24,
      cuisines: ["french", "italian"],
      cuisineMode: "exclude",
    });
  });

  it("applies a filter to the list at once and keeps it in the address", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });

    await userEvent.selectOptions(screen.getByLabelText("Max cook time"), "30 min");

    await waitFor(() =>
      expect(api.listRecipes).toHaveBeenLastCalledWith({ pageSize: 24, maxCookTimeMinutes: 30 }),
    );
    expect(currentLocation()).toBe("/recipes?maxCook=30");
    expect(screen.getByRole("button", { name: /Cook 30 min or less/ })).toBeInTheDocument();
    expect(api.searchRecipes).not.toHaveBeenCalled();
  });

  it("offers the cuisines of the catalog with their counts", async () => {
    const api = apiWithCuisines();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });

    await userEvent.click(await screen.findByRole("checkbox", { name: "Thai 2 recipes" }));

    await waitFor(() => expect(api.listRecipes).toHaveBeenLastCalledWith({ pageSize: 24, cuisines: ["thai"] }));
    expect(screen.queryByRole("checkbox", { name: /^Greek/ })).not.toBeInTheDocument();
    expect(api.listCuisines).toHaveBeenCalledTimes(1);
  });

  it("has no page size for search results: the list has its own", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes?maxCook=30" });
    await screen.findByRole("heading", { name: "Butter Chicken" });
    expect(screen.queryByLabelText("Results per page")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Per page")).toBeInTheDocument();
  });

  it("offers to clear the filters when no recipe fits", async () => {
    const api = apiWith();
    api.listRecipes.mockResolvedValueOnce({ items: [] });
    renderWithApp(<RecipesPage />, { api, route: "/recipes?cuisines=thai&maxCook=15" });
    const empty = await screen.findByRole("heading", { name: "No recipe fits these filters" });

    const panel = empty.parentElement;
    if (!panel) throw new Error("the empty state has no panel");
    await userEvent.click(within(panel).getByRole("button", { name: "Clear filters" }));

    expect(await screen.findByRole("heading", { level: 1, name: "All recipes, A to Z" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes");
  });

  it("keeps looking when a page has no fit and the catalog has more", async () => {
    const api = apiWith();
    api.listRecipes.mockResolvedValueOnce({ items: [], nextCursor: "page-2" });
    renderWithApp(<RecipesPage />, { api, route: "/recipes?cuisines=thai" });

    expect(
      await screen.findByText("No recipe fits in the part of the catalog that was read. More of it is left."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No recipe fits these filters" })).not.toBeInTheDocument();
    api.listRecipes.mockResolvedValueOnce({ items: [named("Green Curry", { cuisine: "thai" })] });

    await userEvent.click(screen.getByRole("button", { name: "Show more recipes" }));

    expect(await screen.findByRole("heading", { name: "Green Curry" })).toBeInTheDocument();
    expect(api.listRecipes).toHaveBeenLastCalledWith({ pageSize: 24, cuisines: ["thai"], cursor: "page-2" });
  });
});

describe("a search", () => {
  it("runs from the address, with every filter in the request", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, {
      api,
      route: "/recipes?q=soup&cuisines=thai,japanese&maxPrep=20&maxCook=30&minServings=2&topK=15",
    });

    expect(await screen.findByRole("heading", { level: 1, name: "Closest to “soup”" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(api.searchRecipes).toHaveBeenCalledExactlyOnceWith({
      query: "soup",
      topK: 15,
      cuisines: ["japanese", "thai"],
      maxPrepTimeMinutes: 20,
      maxCookTimeMinutes: 30,
      minServings: 2,
    });
    expect(api.listRecipes).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Describe what you want to cook")).toHaveValue("soup");
  });

  it("sends one included cuisine as `cuisine` and an exclude list as `excludeCuisines`", async () => {
    const one = apiWith();
    const first = renderWithApp(<RecipesPage />, { api: one, route: "/recipes?q=soup&cuisines=thai" });
    await waitFor(() => expect(one.searchRecipes).toHaveBeenCalledWith({ query: "soup", topK: 10, cuisine: "thai" }));
    first.unmount();

    const excluded = apiWith();
    renderWithApp(<RecipesPage />, { api: excluded, route: "/recipes?q=soup&not=italian,french" });
    await waitFor(() =>
      expect(excluded.searchRecipes).toHaveBeenCalledWith({
        query: "soup",
        topK: 10,
        excludeCuisines: ["french", "italian"],
      }),
    );
  });

  it("ranks results and names each match relative to the best one", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes?q=soup" });

    await screen.findByRole("heading", { name: "Vegetable Miso Ramen" });
    const results = screen.getAllByRole("article");
    expect(results.map((row) => within(row).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "Vegetable Miso Ramen",
      "Spicy Chicken Stew",
      "Greek Salad",
    ]);
    expect(results.map((row) => within(row).getByRole("meter").getAttribute("aria-valuetext"))).toEqual([
      "Top match",
      "Close",
      "Related",
    ]);
    expect(screen.getByText("3 recipes, best match first.")).toBeInTheDocument();
  });

  it("says so when nothing is very close, and calls no row a match", async () => {
    const api = apiWith();
    api.searchRecipes.mockResolvedValue(
      searchOf({
        results: [
          resultFixture({ recipeId: "stew", name: "Spicy Chicken Stew", similarity: 0.21 }),
          resultFixture({ recipeId: "risotto", name: "Mushroom Risotto", similarity: 0.15 }),
        ],
      }),
    );
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });

    expect(await screen.findByText("Nothing very close. These are the nearest 2 recipes.")).toBeInTheDocument();
    const meters = screen.getAllByRole("meter");
    expect(meters.map((meter) => meter.getAttribute("aria-valuetext"))).toEqual(["Nearest", "Related"]);
    expect(meters.map((meter) => meter.getAttribute("aria-valuenow"))).toEqual(["3", "2"]);
  });

  it("never prints the similarity or the distance as a number", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes?q=soup" });
    await screen.findByRole("heading", { name: "Vegetable Miso Ramen" });
    for (const row of screen.getAllByRole("article")) {
      expect(row.textContent).not.toMatch(/0\.\d|\d+\s?%/);
    }
  });

  it("starts a search from the form and writes it to the address", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });

    await userEvent.type(screen.getByLabelText("Describe what you want to cook"), "smoky chicken");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByRole("heading", { name: "Closest to “smoky chicken”" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes?q=smoky+chicken");
    expect(api.searchRecipes).toHaveBeenCalledExactlyOnceWith({ query: "smoky chicken", topK: 10 });
  });

  it("applies a filter at once and keeps it in the address", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    await screen.findByRole("heading", { name: "Closest to “soup”" });

    await userEvent.click(await screen.findByRole("checkbox", { name: "Thai" }));
    await userEvent.selectOptions(screen.getByLabelText("Max cook time"), "30 min");

    await waitFor(() =>
      expect(api.searchRecipes).toHaveBeenLastCalledWith({
        query: "soup",
        topK: 10,
        cuisine: "thai",
        maxCookTimeMinutes: 30,
      }),
    );
    expect(currentLocation()).toBe("/recipes?q=soup&cuisines=thai&maxCook=30");
  });

  it("keeps every change when the filters change with no time between them", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    await screen.findByRole("heading", { name: "Vegetable Miso Ramen" });
    await screen.findByRole("checkbox", { name: "Italian" });

    // Three changes in one task, as fast taps arrive on a slow device. Each one
    // must build on the one before. This fails if the router uses transitions.
    act(() => {
      fireEvent.click(screen.getByRole("checkbox", { name: "Italian" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Greek" }));
      fireEvent.change(screen.getByLabelText("Serves at least"), { target: { value: "4" } });
    });

    await waitFor(() =>
      expect(currentLocation()).toBe("/recipes?q=soup&cuisines=greek%2Citalian&minServings=4"),
    );
    await waitFor(() =>
      expect(api.searchRecipes).toHaveBeenLastCalledWith({
        query: "soup",
        topK: 10,
        cuisines: ["greek", "italian"],
        minServings: 4,
      }),
    );
  });

  it("follows the address when it changes from outside, after a local change", async () => {
    const api = apiWith();
    const user = userEvent.setup();
    renderWithApp(
      <>
        <Link to="/recipes?q=noodles&maxCook=30">A craving link</Link>
        <RecipesPage />
      </>,
      { api, route: "/recipes?q=soup" },
    );
    await screen.findByRole("heading", { name: "Vegetable Miso Ramen" });
    await user.selectOptions(screen.getByLabelText("Serves at least"), "4");
    await waitFor(() => expect(currentLocation()).toBe("/recipes?q=soup&minServings=4"));

    await user.click(screen.getByRole("link", { name: "A craving link" }));

    await waitFor(() => expect(screen.getByRole("searchbox")).toHaveValue("noodles"));
    expect(screen.getByLabelText("Serves at least")).toHaveValue("");
    expect(screen.getByLabelText("Max cook time")).toHaveValue("30");
    await waitFor(() =>
      expect(api.searchRecipes).toHaveBeenLastCalledWith({ query: "noodles", topK: 10, maxCookTimeMinutes: 30 }),
    );
  });

  it("shows the search of the address when the back button comes before the next render", async () => {
    const api = apiWith();
    renderWithApp(
      <>
        <BackButton />
        <RecipesPage />
      </>,
      { api, route: "/recipes?q=stew" },
    );
    await screen.findByRole("heading", { name: "Closest to “stew”" });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "salad" } });

    // One task: the back button arrives before React shows the new address, as
    // it does on a slow device.
    act(() => {
      fireEvent.submit(screen.getByRole("search"));
      fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
    });

    await waitFor(() => expect(currentLocation()).toBe("/recipes?q=stew"));
    expect(screen.getByRole("heading", { name: "Closest to “stew”" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Closest to “salad”" })).not.toBeInTheDocument();
  });

  it("shows each active filter as a chip that removes it", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup&not=italian&maxCook=45&minServings=4" });
    await screen.findByRole("heading", { name: "Closest to “soup”" });
    expect(screen.getByRole("button", { name: /Not Italian/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Serves 4 or more/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Cook 45 min or less/ }));

    await waitFor(() => expect(currentLocation()).toBe("/recipes?q=soup&not=italian&minServings=4"));
    expect(screen.queryByRole("button", { name: /Cook 45 min or less/ })).not.toBeInTheDocument();
  });

  it("loads more matches with the cursor", async () => {
    const api = apiWith();
    api.searchRecipes.mockResolvedValueOnce(searchOf({ nextCursor: "next-1" }));
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    expect(await screen.findByText("3 recipes, best match first. More are available.")).toBeInTheDocument();
    api.searchRecipes.mockResolvedValueOnce(
      searchOf({ results: [resultFixture({ recipeId: "dal", name: "Red Lentil Dal", similarity: 0.18 })] }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Show more matches" }));

    expect(await screen.findByRole("heading", { name: "Red Lentil Dal" })).toBeInTheDocument();
    expect(api.searchRecipes).toHaveBeenLastCalledWith({ query: "soup", topK: 10, cursor: "next-1" });
  });

  it("offers a retry when the search fails", async () => {
    const api = apiWith();
    api.searchRecipes.mockRejectedValueOnce(createApiError("server", 500, "Internal server error"));
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    expect(await screen.findByRole("heading", { name: "The search did not finish" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Vegetable Miso Ramen" })).toBeInTheDocument();
  });

  it("clears the search words, keeps the filters, and shows the filtered list", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup&cuisines=thai" });
    await screen.findByRole("heading", { name: "Closest to “soup”" });

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Thai recipes, A to Z" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes?cuisines=thai");
    expect(screen.getByLabelText("Describe what you want to cook")).toHaveValue("");
    expect(api.listRecipes).toHaveBeenLastCalledWith({ pageSize: 24, cuisines: ["thai"] });
  });

  it("has no control to clear a search when there is none", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });
    expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
  });
});

describe("a search with no result", () => {
  const emptyApi = (): FakeApi => {
    const api = apiWith();
    api.searchRecipes.mockResolvedValue(searchOf({ results: [] }));
    return api;
  };

  it("says it once, in the page heading", async () => {
    renderWithApp(<RecipesPage />, { api: emptyApi(), route: "/recipes?q=birthday+cake" });

    expect(await screen.findByRole("heading", { level: 1, name: "Nothing close to “birthday cake”" })).toBeInTheDocument();
    const results = screen.getByRole("region", { name: "Nothing close to “birthday cake”" });
    expect(within(results).getAllByRole("heading")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: /Closest to/ })).not.toBeInTheDocument();
    expect(screen.getByText("No recipe in the catalog is near these words.")).toBeInTheDocument();
  });

  it("offers the next steps: add the recipe, try an example, or browse all", async () => {
    const api = emptyApi();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=birthday+cake" });
    await screen.findByRole("heading", { name: "Nothing close to “birthday cake”" });

    expect(screen.getByRole("link", { name: "Add this recipe" })).toHaveAttribute("href", "/recipes/new");
    const examples = within(screen.getByRole("list", { name: "Or try one of these" })).getAllByRole("link");
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const example of examples) {
      expect(example.getAttribute("href")).toMatch(/^\/recipes\?q=/);
    }
    expect(screen.queryByRole("button", { name: "Remove the filters" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Browse all recipes" }));

    expect(await screen.findByRole("heading", { level: 1, name: "All recipes, A to Z" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes");
  });

  it("offers to remove the filters first when the search has filters", async () => {
    const api = emptyApi();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup&cuisines=thai&maxCook=15" });
    await screen.findByRole("heading", { name: "Nothing close to “soup”" });
    expect(screen.getByText("No recipe fits both these words and the filters.")).toBeInTheDocument();
    api.searchRecipes.mockResolvedValue(searchOf());

    await userEvent.click(screen.getByRole("button", { name: "Remove the filters" }));

    expect(await screen.findByRole("heading", { name: "Closest to “soup”" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes?q=soup");
  });
});

describe("the filters on a wide screen", () => {
  it("are beside the results, with no button to open them", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });

    const panel = screen.getByRole("complementary", { name: "Filters" });
    expect(within(panel).getByLabelText("Max cook time")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Filters/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("the filters on a phone", () => {
  it("open in a sheet, apply at once, and close with the result count", async () => {
    stubViewport(false);
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    await screen.findByRole("heading", { name: "Vegetable Miso Ramen" });
    expect(screen.queryByRole("complementary", { name: "Filters" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Max cook time")).not.toBeInTheDocument();

    const open = screen.getByRole("button", { name: "Filters" });
    expect(open).toHaveAttribute("aria-haspopup", "dialog");
    await userEvent.click(open);

    const sheet = screen.getByRole("dialog", { name: "Filters" });
    api.searchRecipes.mockResolvedValue(searchOf({ results: searchOf().results.slice(0, 2) }));
    await userEvent.selectOptions(within(sheet).getByLabelText("Serves at least"), "4");

    await waitFor(() => expect(currentLocation()).toBe("/recipes?q=soup&minServings=4"));
    const show = await within(sheet).findByRole("button", { name: "Show 2 recipes" });
    await userEvent.click(show);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Filters (1)" })).toBeInTheDocument();
  });

  it("says in the sheet when more results are available, and when no recipe fits", async () => {
    stubViewport(false);
    const api = apiWith();
    api.listRecipes.mockResolvedValue({ items: CATALOG, nextCursor: "page-2" });
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });

    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    expect(within(sheet).getByRole("button", { name: "Show 3 or more recipes" })).toBeInTheDocument();

    api.listRecipes.mockResolvedValue({ items: [] });
    await userEvent.selectOptions(within(sheet).getByLabelText("Max cook time"), "15 min");

    expect(await within(sheet).findByRole("button", { name: "No recipe fits" })).toBeInTheDocument();
  });

  it("closes the sheet with its close button", async () => {
    stubViewport(false);
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes" });
    await screen.findByRole("heading", { name: "Butter Chicken" });
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));

    await userEvent.click(within(screen.getByRole("dialog", { name: "Filters" })).getByRole("button", { name: "Close filters" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filters" })).not.toBeInTheDocument());
  });
});
