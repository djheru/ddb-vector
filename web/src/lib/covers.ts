import { stableIndex } from "./cuisines";

/**
 * A recipe with no photo of its own gets a type cover: a deep color for its
 * cuisine and the first letter of its name. It is not a photograph, so nobody
 * reads it as a picture of the dish. The colors are `--color-cover-*` in
 * styles/index.css.
 */
export const COVER_TONES = ["pine", "teal", "night", "aubergine", "wine", "umber", "olive"] as const;

export type CoverTone = (typeof COVER_TONES)[number];

/** Literal class names, so Tailwind finds them in the source. */
export const COVER_TONE_CLASS: Record<CoverTone, string> = {
  pine: "bg-cover-pine",
  teal: "bg-cover-teal",
  night: "bg-cover-night",
  aubergine: "bg-cover-aubergine",
  wine: "bg-cover-wine",
  umber: "bg-cover-umber",
  olive: "bg-cover-olive",
};

// A fixed tone per known cuisine keeps a shelf of covers varied. The hash
// alone would give two common cuisines the same color.
const CUISINE_TONE: Record<string, CoverTone> = {
  american: "umber",
  austrian: "night",
  brazilian: "pine",
  british: "night",
  caribbean: "teal",
  chinese: "wine",
  ethiopian: "umber",
  french: "aubergine",
  german: "olive",
  greek: "teal",
  indian: "wine",
  italian: "olive",
  japanese: "night",
  korean: "aubergine",
  lebanese: "pine",
  mexican: "umber",
  "middle eastern": "aubergine",
  moroccan: "wine",
  peruvian: "teal",
  spanish: "umber",
  thai: "pine",
  turkish: "wine",
  vietnamese: "olive",
};

const toneAt = (seed: string): CoverTone =>
  COVER_TONES[stableIndex(seed, COVER_TONES.length)] ?? COVER_TONES[0];

/**
 * The tone of a cuisine. A cuisine outside the list gets a stable tone from
 * its own name. A recipe with no cuisine gets one from the seed (its id).
 */
export const coverTone = (cuisine: string | undefined, seed: string): CoverTone => {
  const key = cuisine?.trim().toLowerCase() ?? "";
  if (key === "") return toneAt(seed);
  return CUISINE_TONE[key] ?? toneAt(key);
};

const FIRST_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** The first letter or digit of the name, in upper case. Empty when it has none. */
export const coverInitial = (name: string): string =>
  (FIRST_LETTER_OR_DIGIT.exec(name)?.[0] ?? "").toUpperCase();
