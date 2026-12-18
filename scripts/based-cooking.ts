/**
 * Converts one recipe of the based.cooking collection into a RecipeInput.
 *
 * based.cooking (https://github.com/LukeSmithxyz/based.cooking) is in the
 * public domain. Each recipe is a Markdown file: front matter with a title,
 * tags, and an author, then an optional introduction, `## Ingredients`, and
 * `## Directions`.
 *
 * The converter removes every contributor credit and donation link:
 * - It never reads the `author` of the front matter into the recipe.
 * - It removes a sentence that holds an address, an e-mail address, a
 *   donation word, or a contributor credit.
 * - It removes a sentence about the source site, and a sentence about a photo
 *   (the catalog does not load the photos of the collection).
 * - It leaves out a recipe whose text still names its author.
 *
 * It does not remove the credit of a recipe that comes from another cook,
 * another site, or a publication. A contributor cannot give away the rights
 * of another person, so the converter leaves that recipe out.
 *
 * Five tables hold the decisions of a person who read the collection:
 * `LEFT_OUT_BY_SLUG`, `SOURCE_PATCHES`, `CUISINE_BY_SLUG`, and, in
 * `based-cooking-estimates.ts`, `ESTIMATES_BY_SLUG` (a time or a number of
 * servings that a file does not give) and `CORRECTIONS_BY_SLUG` (a time or a
 * number of servings that a file gives and that its own text contradicts).
 * Each key is a file name. `import-based-cooking.ts` reports a key that has
 * no file.
 *
 * This module has no file access. `import-based-cooking.ts` reads the files.
 */
import {
  DESCRIPTION_MAX_LENGTH,
  DESCRIPTION_MIN_LENGTH,
  INGREDIENT_AMOUNT_MAX_LENGTH,
  INGREDIENT_NAME_MAX_LENGTH,
  INGREDIENT_NAME_MIN_LENGTH,
  INGREDIENT_UNIT_MAX_LENGTH,
  SERVINGS_MAX,
  SERVINGS_MIN,
  STEP_MAX_LENGTH,
  STEP_MIN_LENGTH,
  TIME_MINUTES_MAX,
  validateRecipeInput,
} from "../functions/shared/types";
import type { Ingredient, RecipeInput } from "../functions/shared/types";
import { CORRECTIONS_BY_SLUG, ESTIMATED_FIELDS, ESTIMATES_BY_SLUG } from "./based-cooking-estimates";
import type { EstimatedField, RecipeCorrection, RecipeEstimate } from "./based-cooking-estimates";

/** The cuisine of a recipe that names no cuisine. */
export const FALLBACK_CUISINE = "international";

/** The unit of a counted ingredient ("2 onions"), as the seed data writes it. */
const COUNT_UNIT = "pieces";

// The API needs an amount and a unit for every ingredient, and the page shows
// "amount unit name". These pairs give a line with no quantity a true reading.
const UNQUANTIFIED = { amount: "as", unit: "needed" } as const;
const TO_TASTE = { amount: "to", unit: "taste" } as const;

const MINUTES_PER_HOUR = 60;
const MAX_NAMES_IN_DESCRIPTION = 4;
const DESCRIPTION_NAME_MAX_LENGTH = 40;
const GROUP_LABEL_MAX_LENGTH = 30;
const AUTHOR_NAME_MIN_LENGTH = 3;
const DETAIL_MAX_LENGTH = 160;
const ELLIPSIS = "…";

export type SkipReason =
  | "third-party-source"
  | "credit-in-text"
  | "held-for-review"
  | "no-ingredients"
  | "no-steps"
  | "invalid";

export interface SourceRecipe {
  /** The file name without its extension. */
  readonly slug: string;
  readonly markdown: string;
  /** The names of the contributors. The converter uses them only to find a credit. */
  readonly authorNames: readonly string[];
}

export interface ConvertedRecipe {
  readonly kind: "converted";
  readonly slug: string;
  readonly recipe: RecipeInput;
  /** The `##` sections that the recipe model has no place for. */
  readonly droppedSections: string[];
  readonly warnings: string[];
  /** The values that the file does not give and that come from the estimate table. */
  readonly estimated: EstimatedField[];
  /** The values that the file gives and that the correction table replaces. */
  readonly corrected: EstimatedField[];
}

export interface SkippedRecipe {
  readonly kind: "skipped";
  readonly slug: string;
  readonly title: string;
  readonly reason: SkipReason;
  readonly detail: string;
}

export type Conversion = ConvertedRecipe | SkippedRecipe;

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const PARENTHESES_WITH_ONLY_A_LINK = /\s*\(\s*\[[^\]]*\]\([^)]*\)\s*\)/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;
const BOLD = /(\*\*|__)(.+?)\1/g;
const EMPHASIS = /(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g;
// "_not_" is emphasis. "pot_roast_mix" is one word.
const UNDERSCORE_EMPHASIS = /(?<![\p{L}\d_])_(?!\s)(.+?)(?<!\s)_(?![\p{L}\d_])/gu;
const CODE = /`([^`]*)`/g;

/** Markdown to plain text. A link keeps its words and loses its address. */
export const plainText = (markdown: string): string =>
  markdown
    .replace(IMAGE, "")
    .replace(PARENTHESES_WITH_ONLY_A_LINK, "")
    .replace(LINK, "$1")
    .replace(HTML_TAG, " ")
    .replace(BOLD, "$2")
    .replace(EMPHASIS, "$1")
    .replace(UNDERSCORE_EMPHASIS, "$1")
    .replace(CODE, "$1")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();

/** Text that says the recipe comes from another cook, another site, or a publication. */
const THIRD_PARTY_SOURCE: readonly RegExp[] = [
  /\bcredits? to\b/i,
  /\boriginal recipe\b/i,
  /\boriginally published\b/i,
  /\badapted from\b/i,
  /\bderived from\b/i,
  /\b(?:simplified|modified) version of\b/i,
  /\bmodification of\b/i,
  /\brecipe (?:is )?by\b/i,
  /\brecipe from (?:\[|[A-Z])/,
  /\btaken from (?:\[|[A-Z])/,
  /\brecipe (?:was |is )?taken from\b/i,
  /\brecipe (?:that |which )?I got from\b/i,
  /\bfound (?:it|this recipe|the recipe) (?:in|on) (?:a|an|the|my) (?:\w+ )?(?:newspaper|magazine|book|cookbook|website|blog|video|channel|forum)\b/i,
  /\bcourtesy of\b/i,
];

/** Text that credits a contributor, asks for money, or points at the source site or off it. */
const CREDIT_OR_DONATION: readonly RegExp[] = [
  /https?:\/\//i,
  /\bwww\.[a-z0-9-]+\./i,
  /[\w.+-]+@[\w-]+\.[a-z]{2,}/i,
  /\b(?:donat\w*|tip jar|bitcoin|btc|monero|xmr|ethereum|paypal|patreon|ko-?fi|liberapay|venmo|buy me a coffee)\b/i,
  /\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,}\b/,
  /\b[48][0-9AB][1-9A-HJ-NP-Za-km-z]{90,}\b/,
  /\b(?:submitted|contributed|written) by\b/i,
  /^(?:author|credits?|contributors?|source)\s*:/i,
  /\b(?:follow|support) me\b/i,
  /\bmy (?:website|blog|channel|youtube|twitter|instagram|github)\b/i,
  /\bsubscribe\b/i,
  /\bauthor['’]s (?:own )?recipe\b/i,
  /\bthis (?:very )?(?:web)?site\b/i,
  /\bthis page\b/i,
  /\bhome ?page\b/i,
  /\bbased\.cooking\b/i,
];

const MARKDOWN_LINK_REMAINDER = /\]\(/;

const isCreditOrDonation = (text: string): boolean =>
  CREDIT_OR_DONATION.some((pattern) => pattern.test(text));

const splitSentences = (text: string): string[] => text.split(/(?<=[.!?])\s+/).filter(Boolean);

/** Removes each sentence that is a contributor credit or a donation request. */
const withoutCredits = (text: string): string =>
  splitSentences(text)
    .filter((sentence) => !isCreditOrDonation(sentence))
    .join(" ");

// The catalog does not load the photos of the collection.
const PHOTO_NOTE = /\s*\([^()]*\b(?:photos?|pictures?|pictured|images?)\b[^()]*\)/gi;
const NAMES_A_PHOTO = /\b(?:photos?|pictures?|pictured)\b/i;

/** Removes a note in parentheses about a photo: "(as in the photo)". */
const withoutPhotoNotes = (text: string): string => text.replace(PHOTO_NOTE, "");

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const namesAuthor = (text: string, authorName: string): boolean =>
  authorName.length >= AUTHOR_NAME_MIN_LENGTH &&
  new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(authorName)}(?![\\p{L}\\d])`, "iu").test(text);

const recipeTexts = (recipe: RecipeInput): string[] => [
  recipe.name,
  recipe.description,
  ...recipe.ingredients.flatMap((ingredient) => [ingredient.amount, ingredient.unit, ingredient.name]),
  ...recipe.steps,
];

/**
 * The last check on a converted recipe: each text that still holds an address,
 * a Markdown link, a donation word, or the name of a contributor.
 */
export const findLeaks = (recipe: RecipeInput, authorNames: readonly string[]): string[] =>
  recipeTexts(recipe).filter(
    (text) =>
      isCreditOrDonation(text) ||
      MARKDOWN_LINK_REMAINDER.test(text) ||
      authorNames.some((authorName) => namesAuthor(text, authorName)),
  );

// ---------------------------------------------------------------------------
// Ingredients
// ---------------------------------------------------------------------------

const FRACTION_CHARACTERS = "½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞";
const NUMBER = String.raw`(?:\d+(?:[.,]\d+)?(?:\s+\d+/\d+|-\d+/\d+|/\d+|\s?[${FRACTION_CHARACTERS}])?|\.\d+|[${FRACTION_CHARACTERS}])`;
const RANGE = String.raw`${NUMBER}(?:\s?[-–—~]\s?${NUMBER}|\s+(?:to|or)\s+${NUMBER})?`;
const QUANTITY = String.raw`(?:(?:[~≈]\s*|about\s+|approx\.?\s+|around\s+|roughly\s+)?${RANGE})`;

/** A unit in the left column is written as the unit in the right column. */
const UNIT_SPELLINGS: Readonly<Record<string, string>> = {
  g: "g",
  gr: "g",
  gram: "g",
  grams: "g",
  gramme: "g",
  grammes: "g",
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogram: "kg",
  kilograms: "kg",
  mg: "mg",
  ml: "ml",
  milliliter: "ml",
  milliliters: "ml",
  millilitre: "ml",
  millilitres: "ml",
  l: "l",
  liter: "l",
  liters: "l",
  litre: "l",
  litres: "l",
  dl: "dl",
  cl: "cl",
  tsp: "tsp",
  tsps: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tbsp: "tbsp",
  tbsps: "tbsp",
  tbs: "tbsp",
  tbl: "tbsp",
  tb: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  handfull: "handful",
  pc: COUNT_UNIT,
  pcs: COUNT_UNIT,
};

/** Units that keep their own spelling. */
const OTHER_UNITS: readonly string[] = [
  "cup",
  "cups",
  "oz",
  "ounce",
  "ounces",
  "fl oz",
  "fluid ounce",
  "fluid ounces",
  "lb",
  "lbs",
  "pound",
  "pounds",
  "clove",
  "cloves",
  "can",
  "cans",
  "tin",
  "tins",
  "jar",
  "jars",
  "bottle",
  "bottles",
  "package",
  "packages",
  "packet",
  "packets",
  "pack",
  "packs",
  "box",
  "boxes",
  "bag",
  "bags",
  "stick",
  "sticks",
  "slice",
  "slices",
  "piece",
  "pieces",
  "pinch",
  "pinches",
  "dash",
  "dashes",
  "handful",
  "handfuls",
  "spoonful",
  "spoonfuls",
  "spoon",
  "spoons",
  "bunch",
  "bunches",
  "sprig",
  "sprigs",
  "stalk",
  "stalks",
  "head",
  "heads",
  "leaf",
  "leaves",
  "drop",
  "drops",
  "quart",
  "quarts",
  "qt",
  "pint",
  "pints",
  "gallon",
  "gallons",
  "inch",
  "inches",
  "cm",
  "sheet",
  "sheets",
  "cube",
  "cubes",
  "part",
  "parts",
  "knob",
  "splash",
  "glass",
  "glasses",
  "shot",
  "shots",
  "fillet",
  "fillets",
  "strip",
  "strips",
  "ear",
  "ears",
  "bulb",
  "bulbs",
];

const UNIT_ALTERNATION = [...Object.keys(UNIT_SPELLINGS), ...OTHER_UNITS]
  .sort((left, right) => right.length - left.length)
  .map((unit) => unit.replace(" ", String.raw`\.?\s`))
  .join("|");

const LEADING_QUANTITY = new RegExp(`^(${QUANTITY})\\s*(.*)$`, "i");
const LEADING_UNIT = new RegExp(`^(${UNIT_ALTERNATION})(?![\\p{L}\\d])\\.?\\s*(.*)$`, "iu");
// A capital T is a tablespoon. A small t is not safe to read as a unit.
const LEADING_CAPITAL_T = /^T(?![\p{L}\d])\.?\s*(.*)$/u;
const LEADING_PARENTHESES = /^\(([^)]*)\)\s*(.*)$/;
const LEADING_ALTERNATIVE = new RegExp(`^[/|]\\s*(${QUANTITY}\\s*[\\p{L}.]+)\\s*(.*)$`, "iu");
// "Butter (200g)" and "Apricot jam (about 300 g | 10 oz)".
const NAME_THEN_QUANTITY_IN_PARENTHESES = /^([^\d(]+?)\s*\(([^()]*)\)$/;
// "Olive oil – 5 tablespoons" and "Boneless Chicken 1/2lb, cubed".
const NAME_THEN_QUANTITY = new RegExp(`^([^\\d]*?[\\p{L})])[\\s,:–—-]+(${QUANTITY}.*)$`, "iu");
const OPTIONAL_MARK = /\s*[[(]\s*optional\s*[\])]\s*/gi;
const OPTIONAL_NOTE = " (optional)";
const MULTIPLICATION_SIGN_BEFORE_A_NAME = /^x\s+(?=\p{L})/iu;
const NAME_THEN_COLON = /^([^:]{2,80}?):\s+(.+)$/;
// "1/4 cup + 1/2 tsp", "2 x 400g", "3 or four", and "30g to 70g" are not one quantity.
const NOT_ONE_QUANTITY = /^(?:(?:\+|plus\b|and\b)\s*[\d½⅓⅔¼¾]|x\s*\d|(?:or|to)\b)/i;
const STARTS_A_NAME = /^[\p{L}("']/u;
const HAS_LETTER = /\p{L}/u;
const DIGIT_OUTSIDE_PARENTHESES = /\d(?![^(]*\))/;
const TO_TASTE_PHRASE = /[,;]?\s*\bto taste\b/i;

const WORD_QUANTITIES: Readonly<Record<string, string>> = {
  a: "1",
  an: "1",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  "half a": "1/2",
  "half an": "1/2",
};
const LEADING_WORD_QUANTITY = /^(half an?|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(.+)$/i;
const A_FEW = /^a (few|couple of|couple)\s+(.+)$/i;

interface Quantity {
  readonly amount: string;
  readonly rest: string;
}

const leadingQuantity = (text: string): Quantity | undefined => {
  const numeric = LEADING_QUANTITY.exec(text);
  if (numeric) return { amount: numeric[1] ?? "", rest: numeric[2] ?? "" };
  const word = LEADING_WORD_QUANTITY.exec(text);
  const amount = word ? WORD_QUANTITIES[(word[1] ?? "").toLowerCase()] : undefined;
  return amount ? { amount, rest: word?.[2] ?? "" } : undefined;
};

interface Unit {
  readonly unit: string;
  /** The unit as the line writes it. */
  readonly written: string;
  readonly rest: string;
}

const leadingUnit = (text: string): Unit | undefined => {
  const capitalT = LEADING_CAPITAL_T.exec(text);
  if (capitalT) return { unit: "tbsp", written: "T", rest: capitalT[1] ?? "" };
  const match = LEADING_UNIT.exec(text);
  if (!match) return undefined;
  const written = match[1] ?? "";
  const spelling = written.toLowerCase().replace(/\.?\s+/g, " ");
  return { unit: UNIT_SPELLINGS[spelling] ?? spelling, written, rest: match[2] ?? "" };
};

const fitsAsName = (name: string): boolean =>
  name.length >= INGREDIENT_NAME_MIN_LENGTH && name.length <= INGREDIENT_NAME_MAX_LENGTH && HAS_LETTER.test(name);

// Where a long line stops to be the name and starts to be a note about it.
const NOTE_STARTS: readonly RegExp[] = [/\s*\(/, /\.\s/, /[,;]\s/, /\s[-–—]\s/];

/** Makes a name fit the API: no end punctuation, a letter, and at most 100 characters. */
const ingredientName = (text: string): string | undefined => {
  const name = text
    .replace(/^of\s+/i, "")
    .replace(/[\s.,;:]+$/, "")
    .trim();
  if (name.length < INGREDIENT_NAME_MIN_LENGTH || !HAS_LETTER.test(name)) return undefined;
  if (name.length <= INGREDIENT_NAME_MAX_LENGTH) return name;
  const withoutNote = NOTE_STARTS.map((start) => name.slice(0, Math.max(name.search(start), 0)).trim()).find(
    fitsAsName,
  );
  if (withoutNote !== undefined) return withoutNote;
  const cut = name.slice(0, INGREDIENT_NAME_MAX_LENGTH - ELLIPSIS.length);
  return `${cut.slice(0, cut.lastIndexOf(" ")).trimEnd()}${ELLIPSIS}`;
};

const ingredient = (amount: string, unit: string, name: string | undefined): Ingredient | undefined =>
  name !== undefined &&
  amount.length > 0 &&
  amount.length <= INGREDIENT_AMOUNT_MAX_LENGTH &&
  unit.length > 0 &&
  unit.length <= INGREDIENT_UNIT_MAX_LENGTH
    ? { amount, unit, name }
    : undefined;

const inParentheses = (notes: readonly string[]): string =>
  notes
    .filter(Boolean)
    .map((note) => ` (${note})`)
    .join("");

/** What may follow the quantity when the caller already has the name. */
type Remainder = "any" | "none" | "a-note";

interface KnownName {
  readonly name: string;
  readonly remainder: Remainder;
}

const STARTS_A_NOTE = /^[,;(/|]/;

/**
 * Reads "quantity [unit] name". With `known`, the name comes from the caller
 * and the text holds the quantity ("320 g | 11 oz").
 */
const quantified = (text: string, known?: KnownName): Ingredient | undefined => {
  const quantity = leadingQuantity(text);
  if (!quantity) return undefined;

  let amount = quantity.amount
    .trim()
    .toLowerCase()
    .replace(/^([~≈])\s+/, "$1");
  let rest = quantity.rest;
  const notes: string[] = [];

  const takeParentheses = (): void => {
    const match = LEADING_PARENTHESES.exec(rest);
    if (!match) return;
    notes.push((match[1] ?? "").trim());
    rest = match[2] ?? "";
  };

  takeParentheses();
  rest = rest.replace(MULTIPLICATION_SIGN_BEFORE_A_NAME, "");
  const unit = leadingUnit(rest);
  if (unit) rest = unit.rest;
  if (NOT_ONE_QUANTITY.test(rest)) return undefined;
  if (rest.startsWith("+")) {
    amount = `${amount}+`;
    rest = rest.slice(1).trim();
  }
  takeParentheses();
  const alternative = LEADING_ALTERNATIVE.exec(rest);
  if (alternative) {
    notes.push((alternative[1] ?? "").trim());
    rest = alternative[2] ?? "";
  }
  rest = rest.replace(/^of\s+/i, "").trim();

  if (known) {
    const remainder = rest.replace(/^[/|,;\s]+/, "").trim();
    if (known.remainder === "none" && remainder) return undefined;
    // "Juice of 1 lemon" is not "1 piece of juice": words after the quantity
    // must be a unit or a note.
    if (known.remainder === "a-note" && remainder && (!unit || !STARTS_A_NOTE.test(rest))) return undefined;
    return ingredient(
      amount,
      unit?.unit ?? COUNT_UNIT,
      ingredientName(`${known.name}${inParentheses([...notes, remainder])}`),
    );
  }
  // "2 Cloves": the word is the ingredient, not a unit.
  if (rest === "" && unit) {
    return ingredient(amount, COUNT_UNIT, ingredientName(`${unit.written}${inParentheses(notes)}`));
  }
  if (!STARTS_A_NAME.test(rest)) return undefined;
  return ingredient(amount, unit?.unit ?? COUNT_UNIT, ingredientName(`${rest}${inParentheses(notes)}`));
};

/** Splits a line into three parts that read the same on the page. */
const asWritten = (text: string): Ingredient | undefined => {
  const [first, second, ...others] = text.split(" ");
  if (first === undefined || second === undefined || others.length === 0) return undefined;
  return ingredient(first, second, ingredientName(others.join(" ")));
};

const readIngredient = (text: string): Ingredient | undefined => {
  const direct = quantified(text);
  if (direct) return direct;

  const aFew = A_FEW.exec(text);
  if (aFew) return ingredient("a", (aFew[1] ?? "").toLowerCase(), ingredientName(aFew[2] ?? ""));

  // "Dash of honey".
  const unitFirst = leadingQuantity(text) ? undefined : leadingUnit(text);
  if (unitFirst && /^of\s+\S/i.test(unitFirst.rest)) {
    return ingredient("1", unitFirst.unit, ingredientName(unitFirst.rest));
  }

  const beforeColon = NAME_THEN_COLON.exec(text);
  if (beforeColon && !leadingQuantity(beforeColon[1] ?? "")) {
    const fromColon = quantified(beforeColon[2] ?? "", { name: (beforeColon[1] ?? "").trim(), remainder: "any" });
    if (fromColon) return fromColon;
  }

  const beforeParentheses = NAME_THEN_QUANTITY_IN_PARENTHESES.exec(text);
  if (beforeParentheses) {
    const fromParentheses = quantified((beforeParentheses[2] ?? "").trim(), {
      name: (beforeParentheses[1] ?? "").trim(),
      remainder: "none",
    });
    if (fromParentheses) return fromParentheses;
  }

  const beforeQuantity = NAME_THEN_QUANTITY.exec(text);
  if (beforeQuantity) {
    const fromEnd = quantified(beforeQuantity[2] ?? "", {
      name: (beforeQuantity[1] ?? "").trim(),
      remainder: "a-note",
    });
    if (fromEnd) return fromEnd;
  }

  if (TO_TASTE_PHRASE.test(text) && !leadingQuantity(text)) {
    const toTaste = ingredient(TO_TASTE.amount, TO_TASTE.unit, ingredientName(text.replace(TO_TASTE_PHRASE, "")));
    if (toTaste) return toTaste;
  }

  // A quantity that this parser cannot read must not turn into "as needed".
  if (DIGIT_OUTSIDE_PARENTHESES.test(text)) {
    const written = asWritten(text);
    if (written) return written;
  }
  return ingredient(UNQUANTIFIED.amount, UNQUANTIFIED.unit, ingredientName(text));
};

/** One line of an ingredient list to an ingredient. No ingredient for a line with no name. */
export const parseIngredient = (line: string): Ingredient | undefined => {
  const whole = plainText(line);
  const optional = /[[(]\s*optional\s*[\])]/i.test(whole);
  const text = plainText(whole.replace(OPTIONAL_MARK, " ")).replace(/[\s.]+$/, "");
  if (!HAS_LETTER.test(text)) return undefined;

  const parsed = readIngredient(text);
  if (!parsed || !optional) return parsed;
  const name = `${parsed.name}${OPTIONAL_NOTE}`;
  return name.length <= INGREDIENT_NAME_MAX_LENGTH ? { ...parsed, name } : parsed;
};

// ---------------------------------------------------------------------------
// Times and servings
// ---------------------------------------------------------------------------

const DECIMAL = String.raw`\d+(?:\.\d+)?`;
const MINUTE_UNIT = "m|min|mins|minute|minutes";
const HOUR_UNIT = "h|hr|hrs|hour|hours";
const TIME_UNIT = `${MINUTE_UNIT}|${HOUR_UNIT}`;
const HOURS_AND_MINUTES = new RegExp(
  `^(${DECIMAL})\\s*(?:${HOUR_UNIT})\\s*(?:and\\s*)?(${DECIMAL})\\s*(?:${MINUTE_UNIT})$`,
);
const TIME_RANGE = new RegExp(
  `^${DECIMAL}\\s*(?:${TIME_UNIT})?\\s*(?:-|–|~|to)\\s*(${DECIMAL})\\s*(${TIME_UNIT})$`,
);
const ONE_TIME = new RegExp(`^(${DECIMAL})\\s*(${TIME_UNIT})$`);
const HOUR_WORD = new RegExp(`^(?:${HOUR_UNIT})$`);
const TIME_PREFIX = /^(?:~|≈|about|approx\.?|around|roughly|at least)\s*/;

const toMinutes = (value: string | undefined, unit: string | undefined): number =>
  Number(value) * (HOUR_WORD.test(unit ?? "") ? MINUTES_PER_HOUR : 1);

/**
 * A prep time or a cook time in minutes. A range gives its upper end. Text
 * with more words than a time gives no time: the time filters must not guess.
 */
export const parseMinutes = (text: string): number | undefined => {
  const value = text.trim().toLowerCase().replace(/\.$/, "").replace(TIME_PREFIX, "");
  const hoursAndMinutes = HOURS_AND_MINUTES.exec(value);
  const range = TIME_RANGE.exec(value);
  const one = ONE_TIME.exec(value);
  const minutes = hoursAndMinutes
    ? Number(hoursAndMinutes[1]) * MINUTES_PER_HOUR + Number(hoursAndMinutes[2])
    : range
      ? toMinutes(range[1], range[2])
      : one
        ? toMinutes(one[1], one[2])
        : undefined;
  if (minutes === undefined || !Number.isFinite(minutes)) return undefined;
  const rounded = Math.round(minutes);
  return rounded >= 0 && rounded <= TIME_MINUTES_MAX ? rounded : undefined;
};

const SERVINGS = /^(\d+)\s*(?:(?:[-–~]|to)\s*\d+)?\+?\s*(?:people|persons|servings|portions)?\s*(?:\([^)]*\))?\.?$/;

/** The number of servings. A range gives its lower end. */
export const parseServings = (text: string): number | undefined => {
  const match = SERVINGS.exec(text.trim().toLowerCase());
  if (!match) return undefined;
  const servings = Number(match[1]);
  return servings >= SERVINGS_MIN && servings <= SERVINGS_MAX ? servings : undefined;
};

// ---------------------------------------------------------------------------
// Cuisine
// ---------------------------------------------------------------------------

/** A tag that names the cuisine of a country, and the cuisine that it gives. */
const CUISINE_BY_TAG: Readonly<Record<string, string>> = {
  american: "american",
  argentinian: "argentinian",
  australian: "australian",
  austrian: "austrian",
  belgian: "belgian",
  brazilian: "brazilian",
  cajun: "american",
  chinese: "chinese",
  danish: "danish",
  dominican: "dominican",
  dutch: "dutch",
  english: "british",
  filipino: "filipino",
  finnish: "finnish",
  french: "french",
  galician: "spanish",
  german: "german",
  greek: "greek",
  hungarian: "hungarian",
  indian: "indian",
  indonesian: "indonesian",
  irish: "irish",
  israeli: "israeli",
  italian: "italian",
  japanese: "japanese",
  lebanese: "lebanese",
  lithuanian: "lithuanian",
  mexican: "mexican",
  "middle eastern": "middle eastern",
  "new zealand": "new zealand",
  palestinian: "palestinian",
  pennsylvania: "american",
  peruvian: "peruvian",
  polish: "polish",
  portuguese: "portuguese",
  quebec: "canadian",
  romanian: "romanian",
  russian: "russian",
  southern: "american",
  spanish: "spanish",
  swedish: "swedish",
  swiss: "swiss",
  thai: "thai",
  tunisian: "tunisian",
  turkish: "turkish",
  ukrainian: "ukrainian",
  uzbek: "uzbek",
  venezuelan: "venezuelan",
  vietnamese: "vietnamese",
  yucatecan: "mexican",
};

/** A tag that names a region. A country tag comes first. */
const REGION_BY_TAG: Readonly<Record<string, string>> = {
  asian: "asian",
  mediterranean: "mediterranean",
  baltic: "baltic",
};

/**
 * The cuisine of a dish that has no cuisine tag, by file name. A dish is here
 * only when its name or its origin leaves no doubt.
 */
const CUISINE_BY_SLUG: Readonly<Record<string, string>> = {
  "apple-strudel": "austrian",
  ayran: "turkish",
  "beef-goulash": "hungarian",
  "bloody-mary-mix": "american",
  carbonade: "belgian",
  "chocolate-chip-cookies": "american",
  damper: "australian",
  "danish-pancake": "danish",
  "drunken-beans": "mexican",
  "egyptian-lentils": "egyptian",
  fajitas: "mexican",
  hummus: "middle eastern",
  "irish-coffee": "irish",
  "italian-mulled-wine": "italian",
  kvass: "russian",
  limoncello: "italian",
  manhattan: "american",
  "milus-fast-kvass": "russian",
  "nashville-chicken": "american",
  "newfoundland-cod-chowder": "canadian",
  pretzels: "german",
  "sausage-rolls": "british",
  "scandinavian-coffee-cake": "scandinavian",
  "steak-tartare": "french",
  "stracciatella-soup": "italian",
  tzatziki: "greek",
};

export const REVIEWED_CUISINE_SLUGS: readonly string[] = Object.keys(CUISINE_BY_SLUG);

export const chooseCuisine = (recipe: {
  readonly slug: string;
  readonly title: string;
  readonly tags: readonly string[];
}): string => {
  const title = recipe.title.toLowerCase();
  const countryTags = recipe.tags.filter((tag) => CUISINE_BY_TAG[tag] !== undefined);
  const countryTag = countryTags.find((tag) => title.includes(tag)) ?? countryTags[0];
  const regionTag = recipe.tags.find((tag) => REGION_BY_TAG[tag] !== undefined);
  return (
    (countryTag === undefined ? undefined : CUISINE_BY_TAG[countryTag]) ??
    (regionTag === undefined ? undefined : REGION_BY_TAG[regionTag]) ??
    CUISINE_BY_SLUG[recipe.slug] ??
    FALLBACK_CUISINE
  );
};

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/**
 * A change to the source text of one recipe, for a sentence that makes no
 * sense when its link is gone. A patch that matches nothing gives a warning.
 */
const SOURCE_PATCHES: Readonly<Record<string, readonly { find: RegExp; replace: string }[]>> = {
  "roasted-chicken-breast": [
    { find: / but if it doesn't, see \[this reddit post\]\([^)]*\)[^.]*\./, replace: "." },
  ],
  // Oats hold no testosterone.
  "overnight-oats": [{ find: / to retain more nutrients like testosterone/, replace: "" }],
};

/** A recipe that the converter leaves out because of what a person read in it. */
const LEFT_OUT_BY_SLUG: Readonly<Record<string, { reason: SkipReason; detail: string }>> = {
  "diannes-southwest-salad": {
    reason: "third-party-source",
    detail: "The dish has the name of a cook who is not the contributor, and the file names no contributor.",
  },
  "gypsy-soup": {
    reason: "held-for-review",
    detail: "The name of the dish uses a word that many Roma people take as an insult. The owner of the catalog decides.",
  },
};

/** Every file name that a review table names. */
export const REVIEWED_SLUGS: readonly string[] = [
  ...new Set([
    ...Object.keys(CUISINE_BY_SLUG),
    ...Object.keys(SOURCE_PATCHES),
    ...Object.keys(LEFT_OUT_BY_SLUG),
    ...Object.keys(ESTIMATES_BY_SLUG),
    ...Object.keys(CORRECTIONS_BY_SLUG),
  ]),
];

type SectionKind = "introduction" | "ingredients" | "directions" | "dropped";

const INGREDIENT_HEADINGS = /^(?:ingredients|spice blend)$/i;
const DIRECTION_HEADINGS = /direction|^frying$|^consumption recommendation$/i;
const INTRODUCTION_HEADINGS = /^description$/i;
const PLAIN_DIRECTIONS_HEADING = /^directions$/i;
const NOTE_HEADINGS = /^(?:notes?|tips?)$/i;

const sectionKind = (heading: string): SectionKind =>
  INGREDIENT_HEADINGS.test(heading)
    ? "ingredients"
    : DIRECTION_HEADINGS.test(heading)
      ? "directions"
      : INTRODUCTION_HEADINGS.test(heading)
        ? "introduction"
        : "dropped";

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
// "- ⏲️ Prep time: 10 min". Some files write the line with no list mark.
const META_LINE = /^\s*(?:[-*+]\s+)?[^\p{L}]*(prep(?:aration)? time|prep|cook(?:ing)? time|servings?)\s*:\s*(.*)$/iu;
// "Serves 3 to 5." The line is a servings line only when all of it is a number.
const SERVES_LINE = /^\s*(?:[-*+]\s+)?[^\p{L}]*serves:?\s+(.+)$/iu;
const HORIZONTAL_RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const ENDS_A_SENTENCE = /[.!?:)]$/;
const NESTED_INDENT = 2;

interface FrontMatter {
  readonly title: string;
  readonly tags: string[];
  readonly body: string;
}

/** Reads the title and the tags. It does not read the author or the date. */
const readFrontMatter = (markdown: string): FrontMatter => {
  const match = FRONT_MATTER.exec(markdown);
  const header = match?.[1] ?? "";
  const title = /^title:\s*(.*)$/m.exec(header)?.[1] ?? "";
  const tagList = /^tags:\s*\[([\s\S]*?)\]/m.exec(header)?.[1] ?? "";
  return {
    title: title.trim().replace(/^(["'])(.*)\1$/, "$2").trim(),
    tags: [...tagList.matchAll(/["']([^"']+)["']/g)].map((tag) => (tag[1] ?? "").trim().toLowerCase()),
    body: match?.[2] ?? markdown,
  };
};

interface ListLine {
  readonly indent: number;
  readonly text: string;
  /** The label of the `###` heading or the "For the sauce:" line above. */
  readonly group: string | undefined;
}

/** "For the Sauce:" and "Sauce Ingredients" to "sauce". */
const groupLabel = (text: string): string | undefined => {
  const label = plainText(text)
    .replace(/:$/, "")
    .replace(/^for\s+(?:the\s+)?/i, "")
    .replace(/\s*ingredients$/i, "")
    .trim()
    .toLowerCase();
  return label.length > 0 && label.length <= GROUP_LABEL_MAX_LENGTH && label !== "based" ? label : undefined;
};

const withGroup = (item: Ingredient, group: string | undefined): Ingredient => {
  if (group === undefined) return item;
  const name = `${item.name} (${group})`;
  return name.length <= INGREDIENT_NAME_MAX_LENGTH ? { ...item, name } : item;
};

const readIngredients = (lines: readonly ListLine[], warnings: string[]): Ingredient[] => {
  const ingredients: Ingredient[] = [];
  let parentGroup: string | undefined;
  let skipChildren = false;

  lines.forEach((line, index) => {
    const nested = line.indent >= NESTED_INDENT;
    const next = lines[index + 1];
    const hasChildren = !nested && next !== undefined && next.indent >= NESTED_INDENT;
    if (!nested) {
      parentGroup = undefined;
      skipChildren = false;
    }
    if (nested && skipChildren) return;
    if (hasChildren && !leadingQuantity(plainText(line.text))) {
      // "- Dough:" with a list under it names a group. It is not an ingredient.
      parentGroup = groupLabel(line.text);
      return;
    }
    // A quantified line with a list under it is an ingredient with notes.
    if (hasChildren) skipChildren = true;

    if (isCreditOrDonation(plainText(line.text))) {
      warnings.push(`ingredient line removed: ${plainText(line.text).slice(0, DETAIL_MAX_LENGTH)}`);
      return;
    }
    const parsed = parseIngredient(line.text);
    if (parsed) ingredients.push(withGroup(parsed, nested ? parentGroup : line.group));
  });
  return ingredients;
};

const withLabel = (label: string | undefined, text: string): string => {
  if (label === undefined) return text;
  const clean = plainText(label).replace(/:$/, "");
  return /[?!.]$/.test(clean) ? `${clean} ${text}` : `${clean}: ${text}`;
};

/** Cuts a step that is too long at the ends of its sentences. */
const fitStep = (step: string): string[] => {
  if (step.length <= STEP_MAX_LENGTH) return [step];
  const parts: string[] = [];
  for (const sentence of splitSentences(step)) {
    const last = parts[parts.length - 1];
    if (last !== undefined && last.length + sentence.length + 1 <= STEP_MAX_LENGTH) {
      parts[parts.length - 1] = `${last} ${sentence}`;
    } else {
      parts.push(sentence);
    }
  }
  return parts;
};

/** Plain text, no credit, no note about a photo, and no step shorter than the API allows. */
const finishSteps = (rawSteps: readonly string[], warnings: string[]): string[] => {
  const steps: string[] = [];
  for (const raw of rawSteps) {
    const text = withoutCredits(withoutPhotoNotes(plainText(raw)));
    if (!HAS_LETTER.test(text)) continue;
    // A step can hold an instruction and a photo in one sentence, so a person must read it.
    if (NAMES_A_PHOTO.test(text)) warnings.push(`step points at a photo: ${text.slice(0, DETAIL_MAX_LENGTH)}`);
    const last = steps[steps.length - 1];
    if (text.length < STEP_MIN_LENGTH && last !== undefined) {
      steps[steps.length - 1] = `${last} ${text}`;
    } else {
      steps.push(text);
    }
  }
  return steps.flatMap(fitStep);
};

const simpleName = (name: string): string =>
  (name.replace(/\s*\([^)]*\)/g, "").split(",")[0] ?? "").trim().toLowerCase();

const joinWords = (words: readonly string[]): string => {
  if (words.length <= 2) return words.join(" and ");
  return `${words.slice(0, -1).join(", ")}, and ${words[words.length - 1] ?? ""}`;
};

/** A description for a recipe that has none: the dish and its first ingredients. */
const describeFromIngredients = (name: string, ingredients: readonly Ingredient[]): string => {
  const names = [...new Set(ingredients.map((item) => simpleName(item.name)))]
    .filter((item) => item.length > 0 && item.length <= DESCRIPTION_NAME_MAX_LENGTH)
    .slice(0, MAX_NAMES_IN_DESCRIPTION);
  return names.length > 0 ? `${name} made with ${joinWords(names)}.` : `A recipe for ${name}.`;
};

/**
 * The introduction as a description: no credit, no sentence about the source
 * site or a photo, and no colon at the end (it pointed at a photo).
 */
const describeFromIntroduction = (markdown: string): string =>
  splitSentences(withoutPhotoNotes(plainText(markdown)))
    .filter((sentence) => !isCreditOrDonation(sentence) && !NAMES_A_PHOTO.test(sentence))
    .join(" ")
    .replace(/\s*:$/, ".");

const fitDescription = (text: string): string => {
  if (text.length <= DESCRIPTION_MAX_LENGTH) return text;
  let description = "";
  for (const sentence of splitSentences(text)) {
    if (description.length + sentence.length + 1 > DESCRIPTION_MAX_LENGTH) break;
    description = description ? `${description} ${sentence}` : sentence;
  }
  return description;
};

const POSSESSIVE_OWNER = /^(\p{L}+)['’]s\s+/u;

/**
 * "Dana's Fast Stew" by Dana to "Fast Stew". The owner is the author when a
 * word of an author name starts with it: "Dan's" by "danastews".
 */
const withoutAuthorPossessive = (title: string, authorNames: readonly string[]): string => {
  const fullName = authorNames.find(
    (name) =>
      name.length >= AUTHOR_NAME_MIN_LENGTH && new RegExp(`^${escapeRegExp(name)}['’]s\\s+`, "i").test(title),
  );
  const owner = (POSSESSIVE_OWNER.exec(title)?.[1] ?? "").toLowerCase();
  const ownerIsAuthor =
    owner.length >= AUTHOR_NAME_MIN_LENGTH &&
    authorNames.some((name) => name.toLowerCase().split(/\s+/).some((word) => word.startsWith(owner)));
  const rest =
    fullName !== undefined
      ? title.replace(new RegExp(`^${escapeRegExp(fullName)}['’]s\\s+`, "i"), "")
      : ownerIsAuthor
        ? title.replace(POSSESSIVE_OWNER, "")
        : title;
  return rest.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
};

const applyPatches = (slug: string, body: string, warnings: string[]): string =>
  (SOURCE_PATCHES[slug] ?? []).reduce((text, patch) => {
    if (!patch.find.test(text)) warnings.push(`source patch matched nothing: ${patch.find.source}`);
    return text.replace(patch.find, patch.replace);
  }, body);

type FileFacts = { readonly [Field in EstimatedField]: number | undefined };

interface Facts {
  readonly values: RecipeEstimate;
  readonly estimated: EstimatedField[];
  readonly corrected: EstimatedField[];
}

/**
 * The times and the servings of a recipe. A value of the file comes first. An
 * estimate fills only a value that the file does not give. A correction
 * replaces only the value that a person read in the file: when the file gives
 * another value, the value of the file stays.
 */
const reviewedFacts = (
  fromFile: FileFacts,
  estimate: RecipeEstimate,
  correction: RecipeCorrection,
  warnings: string[],
): Facts => {
  const values: { -readonly [Field in EstimatedField]?: number } = {};
  const estimated: EstimatedField[] = [];
  const corrected: EstimatedField[] = [];
  for (const field of ESTIMATED_FIELDS) {
    const given = fromFile[field];
    const guess = estimate[field];
    const change = correction[field];
    if (given === undefined) {
      if (change !== undefined) warnings.push(`correction not used: the file gives no ${field}`);
      if (guess !== undefined) {
        values[field] = guess;
        estimated.push(field);
      }
      continue;
    }
    if (guess !== undefined) warnings.push(`estimate not used: the file gives ${field} ${given}`);
    if (change !== undefined && change.from === given) {
      values[field] = change.to;
      corrected.push(field);
      continue;
    }
    values[field] = given;
    if (change !== undefined) {
      warnings.push(`correction not used: the file gives ${field} ${given}, not ${change.from}`);
    }
  }
  return { values, estimated, corrected };
};

export const convertBasedCookingRecipe = (
  source: SourceRecipe,
  estimates: Readonly<Record<string, RecipeEstimate>> = ESTIMATES_BY_SLUG,
  corrections: Readonly<Record<string, RecipeCorrection>> = CORRECTIONS_BY_SLUG,
): Conversion => {
  const warnings: string[] = [];
  const frontMatter = readFrontMatter(source.markdown);
  const title = plainText(frontMatter.title);
  const skip = (reason: SkipReason, detail: string): SkippedRecipe => ({
    kind: "skipped",
    slug: source.slug,
    title,
    reason,
    detail: detail.slice(0, DETAIL_MAX_LENGTH),
  });

  const leftOut = LEFT_OUT_BY_SLUG[source.slug];
  if (leftOut !== undefined) return skip(leftOut.reason, leftOut.detail);

  const body = applyPatches(source.slug, frontMatter.body, warnings);
  const sourceLine = body
    .split(/\r?\n/)
    .find((line) => THIRD_PARTY_SOURCE.some((pattern) => pattern.test(plainText(line)) || pattern.test(line)));
  if (sourceLine !== undefined) return skip("third-party-source", plainText(sourceLine));

  const introduction: string[] = [];
  const ingredientLines: ListLine[] = [];
  const rawSteps: string[] = [];
  const droppedSections: string[] = [];
  let prepTimeMinutes: number | undefined;
  let cookTimeMinutes: number | undefined;
  let servings: number | undefined;

  let kind: SectionKind = "introduction";
  let group: string | undefined;
  let stepLabel: string | undefined;
  let inNote = false;
  // What the last line of the directions was, so that the next line knows
  // whether it goes on with that step or starts a new one.
  let previous: "blank" | "item" | "open-text" | "closed-text" = "blank";

  const addStep = (text: string): void => {
    rawSteps.push(withLabel(stepLabel, text));
    stepLabel = undefined;
  };
  const extendStep = (text: string): void => {
    const last = rawSteps.length - 1;
    if (last < 0) addStep(text);
    else rawSteps[last] = `${rawSteps[last] ?? ""} ${text}`;
  };

  for (const line of body.split(/\r?\n/)) {
    const heading = /^(#{2,4})\s+(.*)$/.exec(line);
    if (heading) {
      const text = plainText(heading[2] ?? "");
      if ((heading[1] ?? "").length === 2) {
        kind = sectionKind(text);
        if (kind === "dropped") droppedSections.push(text);
        group = undefined;
        inNote = false;
        stepLabel = kind === "directions" && !PLAIN_DIRECTIONS_HEADING.test(text) ? text : undefined;
      } else if (kind === "ingredients") {
        group = groupLabel(text);
      } else if (kind === "directions") {
        inNote = NOTE_HEADINGS.test(text);
        stepLabel = inNote ? undefined : text;
      }
      previous = "blank";
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === "" || HORIZONTAL_RULE.test(line)) {
      previous = "blank";
      continue;
    }
    if (kind === "dropped" || inNote || plainText(trimmed) === "") continue;

    const meta = META_LINE.exec(line);
    if (meta && kind !== "directions") {
      const label = (meta[1] ?? "").toLowerCase();
      const value = plainText(meta[2] ?? "");
      if (label.startsWith("prep")) prepTimeMinutes = parseMinutes(value);
      else if (label.startsWith("cook")) cookTimeMinutes = parseMinutes(value);
      else servings = parseServings(value);
      continue;
    }
    const serves = kind === "directions" ? undefined : parseServings(plainText(SERVES_LINE.exec(line)?.[1] ?? ""));
    if (serves !== undefined) {
      servings = serves;
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (kind === "introduction") {
      // A list in the introduction holds facts such as "Wait time: 2 h".
      if (!item) introduction.push(trimmed.replace(/^>\s?/, ""));
      continue;
    }
    if (kind === "ingredients") {
      if (item) {
        ingredientLines.push({ indent: (item[1] ?? "").length, text: item[2] ?? "", group });
      } else if (trimmed.endsWith(":")) {
        group = groupLabel(trimmed);
      }
      continue;
    }

    // Directions.
    if (item) {
      const nested = (item[1] ?? "").length >= NESTED_INDENT && rawSteps.length > 0 && previous !== "blank";
      if (nested) extendStep(item[2] ?? "");
      else addStep(item[2] ?? "");
      previous = "item";
      continue;
    }
    if (previous === "item" || previous === "open-text") extendStep(trimmed);
    else addStep(trimmed);
    previous = ENDS_A_SENTENCE.test(trimmed) && previous !== "item" ? "closed-text" : previous === "item" ? "item" : "open-text";
  }

  const ingredients = readIngredients(ingredientLines, warnings);
  if (ingredients.length === 0) return skip("no-ingredients", "no line of the ingredient list gave an ingredient");
  const steps = finishSteps(rawSteps, warnings);
  if (steps.length === 0) return skip("no-steps", "the directions gave no step");

  const name = withoutAuthorPossessive(title, source.authorNames);
  if (name !== title) warnings.push(`name changed: ${title} to ${name}`);
  const written = fitDescription(describeFromIntroduction(introduction.join(" ")));
  const facts = reviewedFacts(
    { prepTimeMinutes, cookTimeMinutes, servings },
    estimates[source.slug] ?? {},
    corrections[source.slug] ?? {},
    warnings,
  );
  const recipe: RecipeInput = {
    name,
    cuisine: chooseCuisine({ slug: source.slug, title: name, tags: frontMatter.tags }),
    description: written.length >= DESCRIPTION_MIN_LENGTH ? written : describeFromIngredients(name, ingredients),
    ...facts.values,
    ingredients,
    steps,
  };

  const leaks = findLeaks(recipe, source.authorNames);
  if (leaks.length > 0) return skip("credit-in-text", leaks[0] ?? "");
  const validation = validateRecipeInput(recipe);
  if (!validation.ok) return skip("invalid", validation.errors.join("; "));
  return {
    kind: "converted",
    slug: source.slug,
    recipe,
    droppedSections,
    warnings,
    estimated: facts.estimated,
    corrected: facts.corrected,
  };
};
