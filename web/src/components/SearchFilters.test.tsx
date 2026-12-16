import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { CUISINE_FILTER_MAX_ITEMS, EMPTY_SEARCH } from "../lib/searchParams";
import type { SearchState } from "../lib/searchParams";
import { SearchFilters } from "./SearchFilters";
import type { CuisineChoices } from "./SearchFilters";

const SEARCH: SearchState = { ...EMPTY_SEARCH, q: "soup" };

const CATALOG: CuisineChoices = {
  status: "ready",
  counts: [
    { cuisine: "italian", count: 1 },
    { cuisine: "middle eastern", count: 3 },
    { cuisine: "thai", count: 2 },
  ],
};

/** Holds the state, as the recipes page does through the address. */
const setup = (initial: SearchState = SEARCH, cuisineChoices?: CuisineChoices) => {
  const onChange = vi.fn<(next: SearchState) => void>();
  const Harness = () => {
    const [state, setState] = useState(initial);
    return (
      <SearchFilters
        state={state}
        cuisineChoices={cuisineChoices}
        onChange={(next) => {
          onChange(next);
          setState(next);
        }}
      />
    );
  };
  render(<Harness />);
  const latest = (): SearchState | undefined => onChange.mock.calls.at(-1)?.[0];
  return { onChange, latest };
};

describe("cuisine filters", () => {
  it("includes one cuisine", async () => {
    const { latest } = setup();
    await userEvent.click(screen.getByRole("checkbox", { name: "Thai" }));
    expect(latest()).toEqual({ ...SEARCH, cuisineMode: "include", cuisines: ["thai"] });
  });

  it("includes several cuisines, sorted", async () => {
    const { latest } = setup();
    await userEvent.click(screen.getByRole("checkbox", { name: "Thai" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Greek" }));
    expect(latest()).toMatchObject({ cuisineMode: "include", cuisines: ["greek", "thai"] });
  });

  it("excludes cuisines after the mode changes", async () => {
    const { latest } = setup();
    await userEvent.click(screen.getByRole("radio", { name: "Not these" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Italian" }));
    expect(latest()).toMatchObject({ cuisineMode: "exclude", cuisines: ["italian"] });
  });

  it("moves the selected cuisines to the other mode, because the API takes one cuisine filter", async () => {
    const { latest } = setup({ ...SEARCH, cuisineMode: "include", cuisines: ["thai", "greek"] });
    await userEvent.click(screen.getByRole("radio", { name: "Not these" }));
    expect(latest()).toMatchObject({ cuisineMode: "exclude", cuisines: ["greek", "thai"] });
  });

  it("returns to no cuisine filter when the last one is cleared", async () => {
    const { latest } = setup({ ...SEARCH, cuisineMode: "exclude", cuisines: ["thai"] });
    await userEvent.click(screen.getByRole("checkbox", { name: "Not Thai" }));
    expect(latest()).toMatchObject({ cuisineMode: "any", cuisines: [] });
  });

  it("stops at the number of cuisines that the API accepts", () => {
    const tenCuisines = [
      "american",
      "british",
      "chinese",
      "french",
      "greek",
      "indian",
      "italian",
      "japanese",
      "korean",
      "mexican",
    ];
    expect(tenCuisines).toHaveLength(CUISINE_FILTER_MAX_ITEMS);
    setup({ ...SEARCH, cuisineMode: "include", cuisines: tenCuisines });

    expect(screen.getByRole("checkbox", { name: "Thai" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Greek" })).toBeEnabled();
    expect(screen.getByText(`That is the limit of ${CUISINE_FILTER_MAX_ITEMS} cuisines.`)).toBeInTheDocument();
  });

  it("offers a cuisine from a shared link that is not in the usual list", () => {
    setup({ ...SEARCH, cuisineMode: "include", cuisines: ["nigerian"] });
    expect(screen.getByRole("checkbox", { name: "Nigerian" })).toBeChecked();
  });
});

describe("cuisines of the catalog", () => {
  it("offers the cuisines that the catalog has, each with its number of recipes", () => {
    setup(SEARCH, CATALOG);
    const names = screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"));
    expect(names).toEqual(["Italian 1 recipe", "Middle Eastern 3 recipes", "Thai 2 recipes"]);
    expect(screen.getByRole("checkbox", { name: "Thai 2 recipes" }).closest("label")).toHaveTextContent("Thai2");
  });

  it("does not offer a cuisine that no recipe has", () => {
    setup(SEARCH, CATALOG);
    expect(screen.queryByRole("checkbox", { name: /^Greek/ })).not.toBeInTheDocument();
  });

  it("keeps a selected cuisine that the catalog does not have, so it can be cleared", async () => {
    const { latest } = setup({ ...SEARCH, cuisineMode: "include", cuisines: ["greek"] }, CATALOG);
    const greek = screen.getByRole("checkbox", { name: "Greek" });
    expect(greek).toBeChecked();
    await userEvent.click(greek);
    expect(latest()).toMatchObject({ cuisineMode: "any", cuisines: [] });
  });

  it("selects a cuisine by its count label", async () => {
    const { latest } = setup(SEARCH, CATALOG);
    await userEvent.click(screen.getByRole("checkbox", { name: "Middle Eastern 3 recipes" }));
    expect(latest()).toMatchObject({ cuisineMode: "include", cuisines: ["middle eastern"] });
  });

  it("shows only the selected cuisines while the catalog's cuisines load", () => {
    setup({ ...SEARCH, cuisineMode: "include", cuisines: ["thai"] }, { status: "loading" });
    expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"))).toEqual(["Thai"]);
    expect(screen.getByText("Loading the cuisines of the catalog.")).toBeInTheDocument();
  });

  it("says so when the catalog has no recipe yet", () => {
    setup(SEARCH, { status: "ready", counts: [] });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText("The catalog has no cuisine yet.")).toBeInTheDocument();
  });

  it("falls back to the usual list when the counts did not load", () => {
    setup(SEARCH, { status: "unavailable" });
    expect(screen.getByRole("checkbox", { name: "Greek" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Vietnamese" })).toBeInTheDocument();
  });
});

describe("an excluded cuisine", () => {
  it("looks like an included one with the word Not, and is not styled as an error", () => {
    setup({ ...SEARCH, cuisineMode: "exclude", cuisines: ["thai"] }, CATALOG);
    // The name of the checkbox holds the words that the chip shows.
    const chip = screen.getByRole("checkbox", { name: "Not Thai 2 recipes" }).closest("label");
    expect(chip).toHaveTextContent("Not Thai");
    expect(chip?.className).not.toMatch(/chili|line-through/);
    expect(chip).toHaveClass("bg-rail");
  });

  it("has no prefix in the include mode", () => {
    setup({ ...SEARCH, cuisineMode: "include", cuisines: ["thai"] }, CATALOG);
    const chip = screen.getByRole("checkbox", { name: "Thai 2 recipes" }).closest("label");
    expect(chip).not.toHaveTextContent("Not");
    expect(chip).toHaveClass("bg-rail");
  });
});

describe("number filters", () => {
  it.each([
    ["Max prep time", "20 min", { maxPrep: 20 }],
    ["Max cook time", "1 h", { maxCook: 60 }],
    ["Serves at least", "6", { minServings: 6 }],
    ["Results per page", "25", { topK: 25 }],
  ])("%s set to %s", async (label, option, expected) => {
    const { latest } = setup();
    await userEvent.selectOptions(screen.getByLabelText(label), option);
    expect(latest()).toEqual({ ...SEARCH, ...expected });
  });

  it("removes a limit when it is set back to Any", async () => {
    const { latest } = setup({ ...SEARCH, maxCook: 30 });
    await userEvent.selectOptions(screen.getByLabelText("Max cook time"), "Any");
    expect(latest()).toEqual(SEARCH);
    expect(latest()).not.toHaveProperty("maxCook");
  });

  it("offers the results per page for a search only: the A to Z list has its own page size", () => {
    setup({ ...EMPTY_SEARCH, maxCook: 30 });
    expect(screen.queryByLabelText("Results per page")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Max cook time")).toHaveValue("30");
  });

  it("always has a page size, so it offers no Any choice", () => {
    setup();
    const choices = within(screen.getByLabelText("Results per page")).getAllByRole("option");
    expect(choices.map((choice) => choice.textContent)).toEqual(["5", "10", "15", "25"]);
  });

  it("shows a value from a shared link that is not one of the presets", () => {
    setup({ ...SEARCH, maxCook: 37, topK: 7 });
    expect(screen.getByLabelText("Max cook time")).toHaveValue("37");
    expect(screen.getByLabelText("Results per page")).toHaveValue("7");
  });
});

describe("clear filters", () => {
  it("is off when no filter is set", () => {
    setup();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeDisabled();
  });

  it("removes every filter and keeps the words and the page size", async () => {
    const { latest } = setup({
      q: "soup",
      cuisineMode: "exclude",
      cuisines: ["thai"],
      maxPrep: 10,
      maxCook: 30,
      minServings: 4,
      topK: 25,
    });
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(latest()).toEqual({ q: "soup", cuisineMode: "any", cuisines: [], topK: 25 });
  });
});
