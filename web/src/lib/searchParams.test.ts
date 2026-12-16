import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  CUISINE_FILTER_MAX_ITEMS,
  EMPTY_SEARCH,
  isSearchable,
  normalizeCuisines,
  parseSearchState,
  QUERY_MAX_LENGTH,
  searchHref,
  TOP_K_DEFAULT,
  toListFilters,
  toSearchParams,
  toSearchRequest,
} from "./searchParams";
import type { SearchState } from "./searchParams";

const parse = (query: string): SearchState => parseSearchState(new URLSearchParams(query));

describe("parseSearchState", () => {
  it("reads an empty address as the empty search", () => {
    expect(parse("")).toEqual(EMPTY_SEARCH);
  });

  it("reads every parameter", () => {
    expect(parse("q=smoky+chicken&cuisines=thai,mexican&maxPrep=20&maxCook=45&minServings=4&topK=15")).toEqual({
      q: "smoky chicken",
      cuisineMode: "include",
      cuisines: ["mexican", "thai"],
      maxPrep: 20,
      maxCook: 45,
      minServings: 4,
      topK: 15,
    });
  });

  it("reads the exclude list", () => {
    expect(parse("q=noodles&not=italian")).toMatchObject({ cuisineMode: "exclude", cuisines: ["italian"] });
  });

  it("prefers the include list when a link carries both, because the API takes one", () => {
    expect(parse("q=x&cuisines=thai&not=italian")).toMatchObject({
      cuisineMode: "include",
      cuisines: ["thai"],
    });
  });

  it("lower-cases, de-duplicates, and sorts cuisines", () => {
    expect(parse("q=x&cuisines=Thai,%20thai%20,Middle%20Eastern")).toMatchObject({
      cuisines: ["middle eastern", "thai"],
    });
  });

  it("drops cuisine values that the API pattern rejects", () => {
    expect(parse("q=x&cuisines=thai,c0de,<script>,x")).toMatchObject({ cuisines: ["thai"] });
  });

  it.each([
    ["maxPrep=-5", "maxPrep"],
    ["maxPrep=ten", "maxPrep"],
    ["maxCook=10081", "maxCook"],
    ["maxCook=1.5", "maxCook"],
    ["minServings=0", "minServings"],
    ["minServings=1001", "minServings"],
  ] as const)("drops the out-of-contract value %s", (query, key) => {
    expect(parse(`q=x&${query}`)).not.toHaveProperty(key);
  });

  it("accepts zero minutes, which the API allows", () => {
    expect(parse("q=salad&maxCook=0")).toMatchObject({ maxCook: 0 });
  });

  it.each(["topK=0", "topK=26", "topK=many"])("falls back to the default page size for %s", (query) => {
    expect(parse(`q=x&${query}`).topK).toBe(TOP_K_DEFAULT);
  });

  it("trims the query and cuts it at the API limit", () => {
    expect(parse("q=%20%20soup%20").q).toBe("soup");
    expect(parse(`q=${"a".repeat(QUERY_MAX_LENGTH + 50)}`).q).toHaveLength(QUERY_MAX_LENGTH);
  });
});

describe("toSearchParams", () => {
  it("leaves defaults out", () => {
    expect(toSearchParams(EMPTY_SEARCH).toString()).toBe("");
    expect(toSearchParams({ ...EMPTY_SEARCH, q: "soup" }).toString()).toBe("q=soup");
  });

  it("writes every filter", () => {
    const state: SearchState = {
      q: "smoky chicken",
      cuisineMode: "exclude",
      cuisines: ["thai", "italian"],
      maxPrep: 20,
      maxCook: 45,
      minServings: 4,
      topK: 25,
    };
    expect(toSearchParams(state).toString()).toBe(
      "q=smoky+chicken&not=italian%2Cthai&maxPrep=20&maxCook=45&minServings=4&topK=25",
    );
  });

  it("round-trips through the address", () => {
    const state: SearchState = {
      q: "a soup for a rainy day",
      cuisineMode: "include",
      cuisines: ["japanese", "vietnamese"],
      maxCook: 30,
      topK: 5,
    };
    expect(parseSearchState(toSearchParams(state))).toEqual(state);
  });

  it("writes no cuisine parameter for a mode with an empty list", () => {
    expect(toSearchParams({ ...EMPTY_SEARCH, q: "x", cuisineMode: "include" }).toString()).toBe("q=x");
  });
});

describe("searchHref", () => {
  it("builds a link to the recipes page", () => {
    expect(searchHref({ q: "thai cooking", cuisineMode: "include", cuisines: ["thai"] })).toBe(
      "/recipes?q=thai+cooking&cuisines=thai",
    );
  });

  it("links to the plain list for an empty search", () => {
    expect(searchHref({ q: "  " })).toBe("/recipes");
  });
});

describe("isSearchable and activeFilterCount", () => {
  it("needs words: filters alone cannot run a search", () => {
    expect(isSearchable({ ...EMPTY_SEARCH, maxCook: 30 })).toBe(false);
    expect(isSearchable({ ...EMPTY_SEARCH, q: "  " })).toBe(false);
    expect(isSearchable({ ...EMPTY_SEARCH, q: "soup" })).toBe(true);
  });

  it("counts the cuisine filter once, whatever its length", () => {
    expect(activeFilterCount(EMPTY_SEARCH)).toBe(0);
    expect(
      activeFilterCount({
        q: "x",
        cuisineMode: "include",
        cuisines: ["thai", "greek", "indian"],
        maxPrep: 10,
        maxCook: 0,
        minServings: 2,
        topK: 25,
      }),
    ).toBe(4);
  });
});

describe("toSearchRequest", () => {
  const base: SearchState = { ...EMPTY_SEARCH, q: "  noodles  " };

  it("sends the trimmed query and the page size", () => {
    expect(toSearchRequest(base)).toEqual({ query: "noodles", topK: TOP_K_DEFAULT });
  });

  it("uses `cuisine` for one included cuisine", () => {
    const request = toSearchRequest({ ...base, cuisineMode: "include", cuisines: ["thai"] });
    expect(request).toMatchObject({ cuisine: "thai" });
    expect(request).not.toHaveProperty("cuisines");
    expect(request).not.toHaveProperty("excludeCuisines");
  });

  it("uses `cuisines` for several included cuisines", () => {
    const request = toSearchRequest({ ...base, cuisineMode: "include", cuisines: ["thai", "greek"] });
    expect(request).toMatchObject({ cuisines: ["greek", "thai"] });
    expect(request).not.toHaveProperty("cuisine");
    expect(request).not.toHaveProperty("excludeCuisines");
  });

  it("uses `excludeCuisines` for the exclude mode, also for one cuisine", () => {
    const request = toSearchRequest({ ...base, cuisineMode: "exclude", cuisines: ["italian"] });
    expect(request).toMatchObject({ excludeCuisines: ["italian"] });
    expect(request).not.toHaveProperty("cuisine");
    expect(request).not.toHaveProperty("cuisines");
  });

  it("maps the number filters to the API names", () => {
    expect(toSearchRequest({ ...base, maxPrep: 15, maxCook: 0, minServings: 6, topK: 25 })).toEqual({
      query: "noodles",
      topK: 25,
      maxPrepTimeMinutes: 15,
      maxCookTimeMinutes: 0,
      minServings: 6,
    });
  });

  it("adds the cursor for the next page only", () => {
    expect(toSearchRequest(base)).not.toHaveProperty("cursor");
    expect(toSearchRequest(base, "abc")).toMatchObject({ cursor: "abc" });
  });
});

describe("toListFilters", () => {
  const base: SearchState = { ...EMPTY_SEARCH };

  it("sends nothing for a state with no filter", () => {
    expect(toListFilters({ ...base, q: "soup", topK: 25 })).toEqual({});
  });

  it("sends an include list as `cuisines` with no mode, because include is the default", () => {
    expect(toListFilters({ ...base, cuisineMode: "include", cuisines: ["thai", "greek"] })).toEqual({
      cuisines: ["greek", "thai"],
    });
  });

  it("sends an exclude list as `cuisines` with the exclude mode", () => {
    expect(toListFilters({ ...base, cuisineMode: "exclude", cuisines: ["italian"] })).toEqual({
      cuisines: ["italian"],
      cuisineMode: "exclude",
    });
  });

  it("maps the number filters to the API names and keeps a zero", () => {
    expect(toListFilters({ ...base, maxPrep: 0, maxCook: 30, minServings: 4 })).toEqual({
      maxPrepTimeMinutes: 0,
      maxCookTimeMinutes: 30,
      minServings: 4,
    });
  });

  it("ignores a cuisine list when the mode is `any`", () => {
    expect(toListFilters({ ...base, cuisineMode: "any", cuisines: ["thai"] })).toEqual({});
  });
});

describe("normalizeCuisines", () => {
  it("keeps at most the number of cuisines that the API accepts", () => {
    const many = Array.from({ length: CUISINE_FILTER_MAX_ITEMS + 4 }, (_, index) =>
      `cuisine ${String.fromCharCode("a".charCodeAt(0) + index)}`,
    );
    expect(normalizeCuisines(many)).toHaveLength(CUISINE_FILTER_MAX_ITEMS);
  });
});
