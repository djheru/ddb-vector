/** Cuisines the catalog already uses. The API stores them in lower case. */
export const KNOWN_CUISINES = [
  "american",
  "austrian",
  "brazilian",
  "british",
  "caribbean",
  "chinese",
  "ethiopian",
  "french",
  "german",
  "greek",
  "indian",
  "italian",
  "japanese",
  "korean",
  "lebanese",
  "mexican",
  "middle eastern",
  "moroccan",
  "peruvian",
  "spanish",
  "thai",
  "turkish",
  "vietnamese",
] as const;

/** Mirrors the contract: a letter first, then letters, spaces, and hyphens. */
export const CUISINE_PATTERN = /^[a-zA-Z][a-zA-Z\s-]+$/;
export const CUISINE_MIN_LENGTH = 2;
export const CUISINE_MAX_LENGTH = 100;

export const isValidCuisine = (value: string): boolean =>
  value.length >= CUISINE_MIN_LENGTH &&
  value.length <= CUISINE_MAX_LENGTH &&
  CUISINE_PATTERN.test(value);

/** "middle eastern" -> "Middle Eastern". Stored values stay lower case. */
export const cuisineLabel = (cuisine: string): string =>
  cuisine
    .split(/(\s+|-)/)
    .map((part) => (/^[a-zA-Z]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join("");

const FNV_OFFSET_BASIS = 2166136261;
const FNV_PRIME = 16777619;

/** FNV-1a. The same seed always picks the same photo. */
const stableHash = (text: string): number => {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
};

/** A stable choice from `count` options for the same seed. */
export const stableIndex = (seed: string, count: number): number => stableHash(seed) % count;
