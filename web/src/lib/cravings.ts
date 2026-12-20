import { searchHref } from "./searchParams";

/**
 * Example searches. Each one has a close answer in the seed catalog
 * (scripts/data/catalog.json), so no example leads to an empty page. Check a
 * new one against a deployed stage before it goes in this list.
 */
export const EXAMPLE_CRAVINGS = [
  "something spicy with chicken",
  "a crisp salad with feta",
  "noodles in a rich broth",
  "pasta with eggs and cheese",
  "a vegetable curry with chickpeas",
] as const;

export interface Craving {
  readonly label: string;
  readonly href: string;
}

const FAST_MAX_COOK_MINUTES = 30;

/** The short list of the rail. The last one shows a search with a filter. */
export const RAIL_CRAVINGS: readonly Craving[] = [
  { label: "Smoky, with chicken", href: searchHref({ q: "something smoky with chicken" }) },
  { label: "A chickpea curry", href: searchHref({ q: "a vegetable curry with chickpeas" }) },
  { label: "A crisp salad", href: searchHref({ q: "a crisp salad with feta" }) },
  {
    label: "Noodles, fast",
    href: searchHref({ q: "noodles in a rich broth", maxCook: FAST_MAX_COOK_MINUTES }),
  },
];
