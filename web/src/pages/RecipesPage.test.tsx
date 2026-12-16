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
import { groupByInitial, RecipesPage } from "./RecipesPage";

const named = (name: string, overrides: Partial<Recipe> = {}): Recipe =>
  recipeFixture({ recipeId: name.toLowerCase().replace(/\s+/g, "-"), name, ...overrides });

const CATALOG = [named("Butter Chicken", { cuisine: "indian" }), named("Chana Masala"), named("Chicken Tinga Tacos")];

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

const apiWith = (): FakeApi => {
  const api = createFakeApi();
  api.listRecipes.mockResolvedValue({ items: CATALOG });
  api.searchRecipes.mockResolvedValue(searchOf());
  return api;
};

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
  it("shows the catalog in the order the API returns it", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });

    expect(await screen.findByRole("heading", { name: "All recipes, A to Z" })).toBeInTheDocument();
    const names = (await screen.findAllByRole("heading", { level: 3 })).map((heading) => heading.textContent);
    expect(names).toEqual(["Butter Chicken", "Chana Masala", "Chicken Tinga Tacos"]);
    expect(screen.getByText("3 recipes shown.")).toBeInTheDocument();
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

  it("says so when the catalog is empty", async () => {
    const api = apiWith();
    api.listRecipes.mockResolvedValue({ items: [] });
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    expect(await screen.findByRole("heading", { name: "The catalog is empty" })).toBeInTheDocument();
  });

  it("offers a retry when the catalog does not load", async () => {
    const api = apiWith();
    api.listRecipes.mockRejectedValueOnce(createApiError("network", 0, "offline"));
    renderWithApp(<RecipesPage />, { api, route: "/recipes" });
    expect(await screen.findByRole("heading", { name: "The catalog did not load" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Butter Chicken" })).toBeInTheDocument();
  });

  it("keeps the filters behind a button until there is a search", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes" });
    const toggle = screen.getByRole("button", { name: "Filters" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Filters narrow a search\./)).toBeInTheDocument();
  });
});

describe("a search", () => {
  it("runs from the address, with every filter in the request", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, {
      api,
      route: "/recipes?q=soup&cuisines=thai,japanese&maxPrep=20&maxCook=30&minServings=2&topK=15",
    });

    expect(await screen.findByRole("heading", { name: "Closest to “soup”" })).toBeInTheDocument();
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

  it("ranks results and names the match relative to the best one", async () => {
    renderWithApp(<RecipesPage />, { api: apiWith(), route: "/recipes?q=soup" });

    await screen.findByRole("heading", { name: "Vegetable Miso Ramen" });
    const results = screen.getAllByRole("article");
    expect(results.map((row) => within(row).getByRole("heading").textContent)).toEqual([
      "Vegetable Miso Ramen",
      "Spicy Chicken Stew",
      "Greek Salad",
    ]);
    expect(results.map((row) => within(row).getByRole("meter").getAttribute("aria-valuetext"))).toEqual([
      "Closest match",
      "Strong match",
      "Related",
    ]);
    expect(screen.getByText("3 recipes, best match first.")).toBeInTheDocument();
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

    await userEvent.click(screen.getByRole("checkbox", { name: "Thai" }));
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

  it("suggests looser filters when nothing matches a filtered search", async () => {
    const api = apiWith();
    api.searchRecipes.mockResolvedValue(searchOf({ results: [] }));
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup&cuisines=thai" });

    expect(await screen.findByRole("heading", { name: "Nothing matched that craving" })).toBeInTheDocument();
    expect(screen.getByText(/The filters may be too narrow\./)).toBeInTheDocument();
  });

  it("offers a retry when the search fails", async () => {
    const api = apiWith();
    api.searchRecipes.mockRejectedValueOnce(createApiError("server", 500, "Internal server error"));
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    expect(await screen.findByRole("heading", { name: "The search did not finish" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Vegetable Miso Ramen" })).toBeInTheDocument();
  });

  it("goes back to the A to Z list and keeps no search words", async () => {
    const api = apiWith();
    renderWithApp(<RecipesPage />, { api, route: "/recipes?q=soup" });
    await screen.findByRole("heading", { name: "Closest to “soup”" });

    await userEvent.click(screen.getByRole("button", { name: "Back to A to Z" }));

    expect(await screen.findByRole("heading", { name: "All recipes, A to Z" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/recipes");
    expect(screen.getByLabelText("Describe what you want to cook")).toHaveValue("");
  });
});
