/**
 * The rules of the quality pass over the catalog. A model reads one recipe and
 * reports what it finds; the functions here turn that report into a decision.
 * The decision rules are code, so a change of a rule needs no new model call.
 *
 * Three steps use these rules (scripts/curate.ts runs them):
 *
 *   1. Assess. The model lists the defects of a recipe, the ingredients that
 *      the site does not publish, and the cuisine. `decide` gives the verdict:
 *      keep, improve, or remove.
 *   2. Revise. The model returns the whole corrected recipe. `diffRecipes`
 *      compares it with the original. It does not trust the list of changes
 *      that the model writes.
 *   3. Check. A second model call compares the original and the revision.
 *      `tierOf` says if the revision can go to the catalog as it is, if a
 *      person must read it first, or if it is refused.
 *
 * This file calls no API and reads no file.
 */
import { createHash } from "node:crypto";
import { isRecord, validateRecipeInput } from "../functions/shared/types";
import type { Ingredient, RecipeInput } from "../functions/shared/types";

/** One recipe of a catalog snapshot: the fields of the list view that a person can edit. */
export interface CatalogRecipe {
  readonly recipeId: string;
  readonly name: string;
  readonly cuisine: string;
  readonly description: string;
  readonly prepTimeMinutes: number;
  readonly cookTimeMinutes: number;
  readonly servings: number;
  readonly ingredients: readonly Ingredient[];
  readonly steps: readonly string[];
  readonly dietary?: readonly string[];
}

// ---------------------------------------------------------------------------
// Cuisines
// ---------------------------------------------------------------------------

/** The cuisines of the catalog after the pass. `international` is for a dish with no home cuisine. */
export const TARGET_CUISINES = [
  "american",
  "mexican",
  "latin american",
  "british isles",
  "french",
  "italian",
  "iberian",
  "northern european",
  "eastern european",
  "greek",
  "middle eastern",
  "african",
  "indian",
  "chinese",
  "japanese",
  "korean",
  "southeast asian",
  "international",
] as const;

export type TargetCuisine = (typeof TARGET_CUISINES)[number];

/**
 * The cuisines that each group takes in. A cuisine that is in no list names no
 * place (`international`, `asian`, `mediterranean`) or fits no group clearly
 * (`australian`, `uzbek`); the model chooses the group of such a recipe.
 */
export const CUISINE_GROUPS: Readonly<Record<Exclude<TargetCuisine, "international">, readonly string[]>> = {
  american: ["american", "canadian"],
  mexican: ["mexican"],
  "latin american": ["brazilian", "argentinian", "peruvian", "venezuelan", "dominican", "caribbean"],
  "british isles": ["british", "irish"],
  french: ["french"],
  italian: ["italian"],
  iberian: ["spanish", "portuguese"],
  "northern european": ["german", "austrian", "swiss", "dutch", "belgian", "danish", "swedish", "finnish", "scandinavian"],
  "eastern european": ["russian", "ukrainian", "polish", "romanian", "lithuanian", "hungarian"],
  greek: ["greek"],
  "middle eastern": ["middle eastern", "lebanese", "turkish", "israeli", "palestinian", "egyptian"],
  african: ["moroccan", "tunisian", "ethiopian"],
  indian: ["indian"],
  chinese: ["chinese"],
  japanese: ["japanese"],
  korean: ["korean"],
  "southeast asian": ["thai", "vietnamese", "filipino", "indonesian"],
};

const GROUP_BY_CUISINE: ReadonlyMap<string, TargetCuisine> = new Map(
  Object.entries(CUISINE_GROUPS).flatMap(([group, cuisines]) =>
    cuisines.map((cuisine): [string, TargetCuisine] => [cuisine, group as TargetCuisine]),
  ),
);

/** The group of a cuisine that names a place. `undefined` for a cuisine that the model must place. */
export const targetCuisineOf = (cuisine: string): TargetCuisine | undefined =>
  GROUP_BY_CUISINE.get(cuisine.trim().toLowerCase());

// ---------------------------------------------------------------------------
// Ingredients that the site does not publish
// ---------------------------------------------------------------------------

export const EXCLUSION_CATEGORIES = ["pork", "seafood", "offal"] as const;
export type ExclusionCategory = (typeof EXCLUSION_CATEGORIES)[number];

/** A word of the name or of an ingredient line that belongs to an excluded group. */
export interface ExcludedTerm {
  readonly category: ExclusionCategory;
  readonly term: string;
  /** A sauce or seasoning made from an excluded thing. The owner of the site decides these. */
  readonly trace: boolean;
}

/**
 * The owner's rules (2026-12-18):
 *   - no pork, except bacon;
 *   - no seafood, except shrimp, salmon, tuna, tilapia, trout, lobster, crab, and scallops;
 *   - no organ meats, tripe, chitterlings, brains, feet, or ears; beef tongue and oxtail are allowed.
 *
 * The patterns are a cross-check of the model, not the decision. They read the
 * name and the ingredient lines only: the steps say "the fish" for a trout.
 * An allowed thing has no pattern (bacon, lardons, shrimp, oxtail).
 */
const EXCLUDED_WORDS: Readonly<Record<ExclusionCategory, RegExp>> = {
  pork: /\b(?:pork|hams?|prosciutto|pancetta|guanciale|sausages?|chipolatas?|chorizo|salami|pepperoni|lard|speck|mortadella|bratwurst|kielbasa|falukorv|korv|rookworst|wursts?|lingui[cç]a|chouri[cç]o|spare ?ribs|pigs?|carnitas|andouille|fatback|gammon|hot ?dogs?|frankfurters?|nduja|cracklings?|chicharr[oó]n(?:es)?|black pudding)\b/gi,
  seafood:
    /\b(?:fish|white ?fish|cod|haddock|halibut|anchov(?:y|ies)|sardines?|mackerel|herring|octopus|pulpo|squid|calamari|cuttlefish|mussels?|clams?|oysters?|eel|catfish|sea ?bass|snapper|swordfish|anglerfish|monkfish|flounder|pollock|hake|carp|pike|perch|trevally|crawfish|crayfish|langoustines?|caviar|roe|surimi|seafood|shellfish|bacalhau|bacalao|sprats?)\b/gi,
  offal:
    /\b(?:livers?|kidneys?|hearts?|gizzards?|tripe|chitterlings|chitlins|brains?|trotters?|sweetbreads?|giblets|haggis|foie gras|p[aâ]t[eé]|tongue|(?:pig|pork|hog|chicken|duck|cow|beef|calf|lamb)(?:'s|s)?\s+(?:feet|foot|ears?))\b/gi,
};

/** Sauces and seasonings made from an excluded thing. Each is reported under one name. */
const TRACE_PHRASES: readonly { readonly term: string; readonly category: ExclusionCategory; readonly pattern: RegExp }[] = [
  // "Fish/Oyster Sauce" names two sauces with one word "sauce". The word "oyster" stays for the next pattern.
  { term: "fish sauce", category: "seafood", pattern: /\bfish(?: sauce\b|(?=\s*(?:\/|or|and|&)\s*oyster(?:-flavou?red)? sauce\b))/gi },
  { term: "oyster sauce", category: "seafood", pattern: /\boyster(?:-flavou?red)? sauce\b/gi },
  // People spell it in many ways. The sauce holds anchovies.
  { term: "worcestershire", category: "seafood", pattern: /\bwor[a-z]{0,3}(?:ster(?:s?hire)?|sts?hire)(?: sauce)?\b/gi },
  { term: "anchovy paste", category: "seafood", pattern: /\banchovy paste\b/gi },
  { term: "dashi", category: "seafood", pattern: /\bdashi\b/gi },
  { term: "bonito", category: "seafood", pattern: /\bbonito(?: flakes)?\b/gi },
  // A stock is the same case as dashi: made from the thing, and not the thing on the plate.
  { term: "fish stock", category: "seafood", pattern: /\b(?:fish|seafood|shellfish) (?:stock|broth|bouillon|fumet)\b/gi },
  { term: "clam juice", category: "seafood", pattern: /\bclam (?:juice|stock|broth)\b/gi },
  { term: "pork stock", category: "pork", pattern: /\b(?:pork|ham) (?:stock|broth|bouillon)\b/gi },
];

/** Phrases that hold an excluded word and are not the excluded thing. */
const ALLOWED_PHRASES =
  /\b(?:kidney beans?|artichoke hearts?|hearts? of (?:palm|romaine|lettuce)|romaine hearts?|hemp hearts?|wood ears?|ears? of corn|corn ears?|(?:beef|ox|cow|veal)(?:'s)? tongues?|p[aâ]te (?:[aà] choux|bris[eé]e|sucr[eé]e|feuillet[eé]e)|shrimp paste)\b/gi;

const BLANK = " ";

/** The seafood that the owner allows. */
const ALLOWED_SEAFOOD_WORDS = "shrimps?|prawns?|salmon|tuna|tilapia|trout|lobsters?|crabs?|crabmeat|scallops?";
const ALLOWED_SEAFOOD = new RegExp(`\\b(?:${ALLOWED_SEAFOOD_WORDS})\\b`, "i");

/** What the owner allows inside the three groups. */
const ALLOWED_WORDS = new RegExp(`\\b(?:bacon|lardons?|${ALLOWED_SEAFOOD_WORDS}|ox ?tails?|tongues?)\\b`, "i");

/**
 * A word for the whole group. Beside an allowed kind it names that kind:
 * "tilapia fish fillets", "lobster tail or crab (seafood filling)".
 */
const GENERAL_SEAFOOD_WORDS: ReadonlySet<string> = new Set(["fish", "white fish", "whitefish", "seafood", "shellfish"]);

const isGeneralWord = (found: ExcludedTerm): boolean => !found.trace && GENERAL_SEAFOOD_WORDS.has(found.term);

/** The excluded words of one text: the name, or one ingredient line. */
const termsOfSegment = (segment: string): ExcludedTerm[] => {
  let text = segment.replace(ALLOWED_PHRASES, BLANK);
  const found: ExcludedTerm[] = [];
  for (const { term, category, pattern } of TRACE_PHRASES) {
    if (text.search(pattern) >= 0) found.push({ category, term, trace: true });
    text = text.replace(pattern, BLANK);
  }
  for (const category of EXCLUSION_CATEGORIES) {
    for (const match of text.match(EXCLUDED_WORDS[category]) ?? []) {
      found.push({ category, term: match.toLowerCase().replace(/\s+/g, " "), trace: false });
    }
  }
  return found;
};

const withoutGeneralWords = (text: string, allowedKindStandsForThem: boolean): ExcludedTerm[] =>
  termsOfSegment(text).filter((found) => !(allowedKindStandsForThem && isGeneralWord(found)));

/** The excluded words of the name. An allowed kind anywhere in the recipe stands for a general word of the name. */
const excludedTermsOfName = (recipe: Pick<CatalogRecipe, "name" | "ingredients">): ExcludedTerm[] => {
  const texts = [recipe.name, ...recipe.ingredients.map((ingredient) => ingredient.name)];
  return withoutGeneralWords(recipe.name, texts.some((text) => ALLOWED_SEAFOOD.test(text)));
};

/**
 * The excluded words in the name and the ingredient lines of a recipe, each one time.
 *
 * A general word is not reported when an allowed kind stands for it: in the
 * same ingredient line, or, for a general word of the name ("Fish and Chips"),
 * anywhere in the recipe. A named kind (cod, squid) is always reported.
 */
export const findExcludedTerms = (recipe: Pick<CatalogRecipe, "name" | "ingredients">): ExcludedTerm[] => {
  const ofLines = recipe.ingredients.flatMap((ingredient) => withoutGeneralWords(ingredient.name, ALLOWED_SEAFOOD.test(ingredient.name)));
  const found = new Map<string, ExcludedTerm>();
  for (const term of [...excludedTermsOfName(recipe), ...ofLines]) found.set(`${term.category}:${term.term}`, term);
  return [...found.values()];
};

/**
 * True for a text that names an allowed ingredient and no excluded one, such
 * as "shrimp" or "lobster tail or crab". A model that reports such a text as
 * excluded made an error, and that error could put a good recipe on the remove list.
 */
const termsOfText = (ingredient: string): ExcludedTerm[] =>
  findExcludedTerms({ name: "", ingredients: [{ amount: "", unit: "", name: ingredient }] });

const namesOnlyAllowed = (ingredient: string): boolean =>
  ALLOWED_WORDS.test(ingredient) && termsOfText(ingredient).length === 0;

/** A plain white fish. Tilapia does the same work in a batter, a taco, a chowder, a stew, or a curry. */
const WHITE_FISH_TERMS: ReadonlySet<string> = new Set([
  ...["fish", "white fish", "whitefish", "cod", "haddock", "halibut", "pollock", "hake", "flounder"],
  ...["sea bass", "seabass", "snapper", "catfish", "perch", "pike"],
]);
const WHITE_FISH_SUBSTITUTE = "tilapia";
/** A smoked, salted, or tinned fish is its own ingredient. Tilapia does not take its place. */
const PRESERVED = /\b(?:smoked|salt(?:ed)?|dried|cured|pickled|canned|tinned)\b/i;

const namesPlainWhiteFish = (ingredient: string): boolean => {
  const terms = termsOfText(ingredient).filter((found) => !found.trace);
  return terms.length > 0 && terms.every((found) => WHITE_FISH_TERMS.has(found.term)) && !PRESERVED.test(ingredient);
};

// ---------------------------------------------------------------------------
// Facts that need no model
// ---------------------------------------------------------------------------

/** The converter writes this pair for an ingredient line with no amount in the source. */
export const NO_AMOUNT = { amount: "as", unit: "needed" } as const;

export interface MechanicalFacts {
  readonly stepCount: number;
  /** The characters of all steps. */
  readonly methodChars: number;
  readonly ingredientCount: number;
  /** The ingredient lines with no amount in the source. */
  readonly noAmountCount: number;
}

const hasNoAmount = (ingredient: Ingredient): boolean =>
  ingredient.amount === NO_AMOUNT.amount && ingredient.unit === NO_AMOUNT.unit;

export const mechanicalFacts = (recipe: Pick<CatalogRecipe, "ingredients" | "steps">): MechanicalFacts => ({
  stepCount: recipe.steps.length,
  methodChars: recipe.steps.reduce((total, step) => total + step.length, 0),
  ingredientCount: recipe.ingredients.length,
  noAmountCount: recipe.ingredients.filter(hasNoAmount).length,
});

// ---------------------------------------------------------------------------
// The assessment of the model
// ---------------------------------------------------------------------------

export const DEFECT_KINDS = [
  "not_a_recipe",
  "missing_quantity",
  "missing_ingredient",
  "unused_ingredient",
  "missing_step",
  "missing_temperature_or_time",
  "unclear_step",
  "implausible_value",
  "wrong_time_or_servings",
  "unsafe",
  "ingredient_format",
  "low_quality_ingredient",
  "weak_description",
  "other",
] as const;
export type DefectKind = (typeof DEFECT_KINDS)[number];

/**
 * blocking: a cook cannot make the dish from the text.
 * major: a cook must guess something that changes the result.
 * minor: wording, order, or a detail that a cook can work out.
 */
export const SEVERITIES = ["blocking", "major", "minor"] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Defect {
  readonly kind: DefectKind;
  readonly severity: Severity;
  readonly detail: string;
}

/**
 * core: the dish is named for the ingredient or is not the same dish without it.
 * swappable: a standard substitute keeps the dish.
 * trace: a sauce or seasoning made from an excluded thing, used in a small amount.
 */
export const EXCLUDED_ROLES = ["core", "swappable", "trace"] as const;
export type ExcludedRole = (typeof EXCLUDED_ROLES)[number];

export interface ExcludedFinding {
  readonly ingredient: string;
  readonly category: ExclusionCategory;
  readonly role: ExcludedRole;
  /** The substitute for a swappable ingredient. Empty for the other roles. */
  readonly substitute: string;
}

export interface Assessment {
  readonly isRecipe: boolean;
  readonly defects: readonly Defect[];
  readonly excluded: readonly ExcludedFinding[];
  /** An editor can repair every blocking and major defect from the text and standard practice. */
  readonly repairable: boolean;
  readonly cuisine: TargetCuisine;
  readonly summary: string;
}

const isOneOf =
  <Value extends string>(values: readonly Value[]) =>
  (value: unknown): value is Value =>
    typeof value === "string" && (values as readonly string[]).includes(value);

const isDefectKind = isOneOf(DEFECT_KINDS);
const isSeverity = isOneOf(SEVERITIES);
const isExclusionCategory = isOneOf(EXCLUSION_CATEGORIES);
const isExcludedRole = isOneOf(EXCLUDED_ROLES);
const isTargetCuisine = isOneOf(TARGET_CUISINES);

/** Reads a list with `parseItem`. `undefined` when the value is no list or one item does not parse. */
const parseList = <Item>(value: unknown, parseItem: (item: unknown) => Item | undefined): Item[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const items: Item[] = [];
  for (const entry of value) {
    const item = parseItem(entry);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return items;
};

const parseDefect = (value: unknown): Defect | undefined => {
  if (!isRecord(value)) return undefined;
  const { kind, severity, detail } = value;
  if (!isDefectKind(kind) || !isSeverity(severity) || typeof detail !== "string") return undefined;
  return { kind, severity, detail };
};

const parseExcludedFinding = (value: unknown): ExcludedFinding | undefined => {
  if (!isRecord(value)) return undefined;
  const { ingredient, category, role, substitute } = value;
  if (typeof ingredient !== "string" || !isExclusionCategory(category) || !isExcludedRole(role)) return undefined;
  if (typeof substitute !== "string") return undefined;
  return { ingredient, category, role, substitute };
};

/** Reads the answer of the assessment call. `undefined` when it does not have the agreed shape. */
export const parseAssessment = (value: unknown): Assessment | undefined => {
  if (!isRecord(value)) return undefined;
  const defects = parseList(value.defects, parseDefect);
  const excluded = parseList(value.excluded, parseExcludedFinding);
  const { isRecipe, repairable, cuisine, summary } = value;
  if (defects === undefined || excluded === undefined) return undefined;
  if (typeof isRecipe !== "boolean" || typeof repairable !== "boolean") return undefined;
  if (!isTargetCuisine(cuisine) || typeof summary !== "string") return undefined;
  return { isRecipe, defects, excluded, repairable, cuisine, summary };
};

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

export type Verdict = "keep" | "improve" | "remove";

export interface Decision {
  readonly verdict: Verdict;
  /** Why the recipe is removed, or what the revision must repair. */
  readonly reasons: readonly string[];
  readonly cuisine: TargetCuisine;
  readonly cuisineChanged: boolean;
  /** Excluded ingredients that are the dish. The recipe is removed. */
  readonly core: readonly ExcludedFinding[];
  /** Excluded ingredients that the revision replaces. */
  readonly substitutions: readonly ExcludedFinding[];
  /** Sauces and seasonings made from an excluded thing. The owner of the site decides these. */
  readonly traces: readonly ExcludedFinding[];
  /** Findings of the model about an ingredient that the owner allows. The decision does not use them. */
  readonly dismissed: readonly ExcludedFinding[];
  /** Excluded words of the word scan in a group for which the model reports nothing of that kind (sauce or not). */
  readonly scanOnly: readonly ExcludedTerm[];
}

/**
 * The model gives each excluded ingredient a role, and the role decides if the
 * recipe goes. The same recipe got "swappable" in two runs and "core" in a
 * third for cod in fish and chips. So the code settles that one class: a plain
 * white fish is always replaced, and the owner sees the replacement.
 */
const withSettledRole = (found: ExcludedFinding): ExcludedFinding =>
  found.role === "core" && namesPlainWhiteFish(found.ingredient)
    ? { ...found, role: "swappable", substitute: WHITE_FISH_SUBSTITUTE }
    : found;

// A model does not report every time that most amounts are absent. The count
// of a script does, and the editor then decides which lines need an amount.
const BARE_LINES_FOR_REPAIR_MIN = 2;
const BARE_SHARE_FOR_REPAIR = 0.5;

/**
 * The removal bar that the owner approved (2026-12-18). A recipe is removed when
 *   - the text is not a recipe;
 *   - a cook cannot make the dish from the text, and an editor cannot repair it;
 *   - an excluded ingredient is the dish.
 * Near-duplicates are found in a different step, because they need two recipes.
 *
 * A recipe that is named after an excluded ingredient ("Chorizo & Chickpea
 * Soup") is that case whatever the model says: a substitute makes the name
 * false. The owner chose the delete list over a substitute for a sausage dish
 * (2026-12-18). A plain white fish is the exception: tilapia takes its place.
 */
export const decide = (recipe: CatalogRecipe, assessment: Assessment): Decision => {
  const cuisine = targetCuisineOf(recipe.cuisine) ?? assessment.cuisine;
  const dismissed = assessment.excluded.filter((found) => namesOnlyAllowed(found.ingredient));
  const reportedByModel = assessment.excluded.filter((found) => !namesOnlyAllowed(found.ingredient)).map(withSettledRole);
  // The scan and the model name things in different words, so the comparison
  // is by group, apart for sauces and for the other ingredients.
  const reportKeyOf = (category: ExclusionCategory, trace: boolean): string => `${category}:${trace}`;
  const reported = new Set(reportedByModel.map((found) => reportKeyOf(found.category, found.role === "trace")));
  const unreported = findExcludedTerms(recipe).filter((found) => !reported.has(reportKeyOf(found.category, found.trace)));
  // A model can miss the fish of a fish soup ("Fish, raw"). The rule for a plain
  // white fish needs no model, so it settles each such line that the scan found.
  const whiteFishUnreported = unreported.some((found) => !found.trace && WHITE_FISH_TERMS.has(found.term));
  const foundByScan = (whiteFishUnreported ? recipe.ingredients.filter((line) => namesPlainWhiteFish(line.name)) : []).map(
    (line): ExcludedFinding => ({ ingredient: line.name, category: "seafood", role: "swappable", substitute: WHITE_FISH_SUBSTITUTE }),
  );
  const settledByScan = new Set(foundByScan.flatMap((found) => termsOfText(found.ingredient)).map((found) => found.term));
  const scanOnly = unreported.filter((found) => found.trace || !settledByScan.has(found.term));
  const excluded = [...reportedByModel, ...foundByScan];
  const core = excluded.filter((found) => found.role === "core");
  const substitutions = excluded.filter((found) => found.role === "swappable");
  const traces = excluded.filter((found) => found.role === "trace");
  const shared = { cuisine, cuisineChanged: cuisine !== recipe.cuisine, core, substitutions, traces, dismissed, scanOnly };

  const blocking = assessment.defects.filter((defect) => defect.severity === "blocking");
  const namedAfter = excludedTermsOfName(recipe)
    .filter((found) => !found.trace && !WHITE_FISH_TERMS.has(found.term))
    .map((found) => found.term);
  const removal = [
    ...(assessment.isRecipe ? [] : ["not a recipe"]),
    ...(namedAfter.length > 0 ? [`named after an excluded ingredient: ${namedAfter.join(", ")}`] : []),
    ...core.map((found) => `excluded ${found.category}: ${found.ingredient}`),
    ...(blocking.length > 0 && !assessment.repairable
      ? blocking.map((defect) => `cannot be repaired: ${defect.detail}`)
      : []),
  ];
  if (removal.length > 0) return { verdict: "remove", reasons: removal, ...shared };

  const bare = recipe.ingredients.filter(hasNoAmount);
  const amountsReported = assessment.defects.some((defect) => defect.kind === "missing_quantity");
  const mostAmountsAbsent =
    bare.length >= BARE_LINES_FOR_REPAIR_MIN && bare.length / recipe.ingredients.length > BARE_SHARE_FOR_REPAIR;
  const repairs = [
    ...assessment.defects.map((defect) => `${defect.severity} ${defect.kind}: ${defect.detail}`),
    ...(mostAmountsAbsent && !amountsReported
      ? [`${bare.length} of ${recipe.ingredients.length} ingredient lines have no amount: ${bare.map((ingredient) => ingredient.name).join("; ")}`]
      : []),
    ...substitutions.map((found) => `replace ${found.ingredient} with ${found.substitute}`),
  ];
  return { verdict: repairs.length > 0 ? "improve" : "keep", reasons: repairs, ...shared };
};

/**
 * A removal that a person decided: the weaker recipe of a near-duplicate pair,
 * or a recipe that the owner does not want. `decide` reads one recipe, so it
 * cannot see either. The reason of the person joins the reasons of the rules.
 */
export const withRemovalByHand = (decision: Decision, reason: string | undefined): Decision => {
  if (reason === undefined) return decision;
  return { ...decision, verdict: "remove", reasons: decision.verdict === "remove" ? [...decision.reasons, reason] : [reason] };
};

/**
 * A file that a person writes: an object of recipe id and text. The text is
 * the reason of a removal by hand, or the problem that a person found in an edit.
 */
export const parseTextByRecipe = (value: unknown): Map<string, string> | undefined => {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  const hasText = (entry: [string, unknown]): entry is [string, string] =>
    typeof entry[1] === "string" && entry[1].trim() !== "";
  return entries.every(hasText) ? new Map(entries) : undefined;
};

// ---------------------------------------------------------------------------
// The revision of the model
// ---------------------------------------------------------------------------

export const CHANGE_KINDS = [
  "wording",
  "step_order_or_split",
  "added_step",
  "added_detail",
  "changed_method",
  "added_ingredient",
  "removed_ingredient",
  "ingredient_format",
  "estimated_quantity",
  "changed_quantity",
  "changed_time_or_servings",
  "substitution",
  "description",
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface DeclaredChange {
  readonly kind: ChangeKind;
  readonly detail: string;
}

/** The fields that a revision can change. The cuisine and the dietary tags are not among them. */
export interface RevisedRecipe {
  readonly name: string;
  readonly description: string;
  readonly prepTimeMinutes: number;
  readonly cookTimeMinutes: number;
  readonly servings: number;
  readonly ingredients: readonly Ingredient[];
  readonly steps: readonly string[];
}

export interface Revision {
  readonly recipe: RevisedRecipe;
  readonly changes: readonly DeclaredChange[];
  /** Defects that the editor could not repair without an invented fact. */
  readonly unresolved: readonly string[];
}

const isChangeKind = isOneOf(CHANGE_KINDS);
const parseText = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

const parseIngredient = (value: unknown): Ingredient | undefined => {
  if (!isRecord(value)) return undefined;
  const { name, amount, unit } = value;
  if (typeof name !== "string" || typeof amount !== "string" || typeof unit !== "string") return undefined;
  return { name, amount, unit };
};

const parseDeclaredChange = (value: unknown): DeclaredChange | undefined => {
  if (!isRecord(value)) return undefined;
  const { kind, detail } = value;
  if (!isChangeKind(kind) || typeof detail !== "string") return undefined;
  return { kind, detail };
};

const parseRevisedRecipe = (value: unknown): RevisedRecipe | undefined => {
  if (!isRecord(value)) return undefined;
  const ingredients = parseList(value.ingredients, parseIngredient);
  const steps = parseList(value.steps, parseText);
  const { name, description, prepTimeMinutes, cookTimeMinutes, servings } = value;
  if (ingredients === undefined || steps === undefined) return undefined;
  if (typeof name !== "string" || typeof description !== "string") return undefined;
  if (typeof prepTimeMinutes !== "number" || typeof cookTimeMinutes !== "number" || typeof servings !== "number") {
    return undefined;
  }
  return { name, description, prepTimeMinutes, cookTimeMinutes, servings, ingredients, steps };
};

/** Reads the answer of the revision call. `undefined` when it does not have the agreed shape. */
export const parseRevision = (value: unknown): Revision | undefined => {
  if (!isRecord(value)) return undefined;
  const recipe = parseRevisedRecipe(value.recipe);
  const changes = parseList(value.changes, parseDeclaredChange);
  const unresolved = parseList(value.unresolved, parseText);
  if (recipe === undefined || changes === undefined || unresolved === undefined) return undefined;
  return { recipe, changes, unresolved };
};

/**
 * The body of an update call. An update replaces every editable attribute, so
 * the dietary tags of the original go with it. The cuisine comes from `decide`.
 */
export const toRecipeInput = (original: CatalogRecipe, revised: RevisedRecipe, cuisine: TargetCuisine): RecipeInput => ({
  name: revised.name,
  cuisine,
  ...(original.dietary !== undefined && original.dietary.length > 0 && { dietary: [...original.dietary] }),
  prepTimeMinutes: revised.prepTimeMinutes,
  cookTimeMinutes: revised.cookTimeMinutes,
  servings: revised.servings,
  description: revised.description,
  ingredients: revised.ingredients.map((ingredient) => ({ ...ingredient })),
  steps: [...revised.steps],
});

/** The reasons for which the API refuses a recipe. Empty when the API accepts it. */
export const validationErrorsOf = (input: RecipeInput): string[] => {
  const result = validateRecipeInput(input);
  return result.ok ? [] : result.errors;
};

// ---------------------------------------------------------------------------
// The difference between an original and its revision
// ---------------------------------------------------------------------------

export interface RecipeDiff {
  readonly stepsChanged: boolean;
  readonly descriptionChanged: boolean;
  /**
   * Changes that a person must read: the name, a time, the servings, an
   * ingredient that is new or gone, and an amount. Empty when the revision
   * changes only the wording of the steps, the description, or the split of an
   * ingredient line into amount, unit, and name.
   */
  readonly contentChanges: readonly string[];
}

const NUMBER_FIELDS = ["prepTimeMinutes", "cookTimeMinutes", "servings"] as const;

/** Words of an ingredient line that do not name the ingredient: units, and the markers for "no amount". */
const NON_CONTENT_WORDS: ReadonlySet<string> = new Set([
  ...["pieces", "piece", "needed", "taste", "optional", "about", "approximately", "and", "the", "for", "into", "with"],
  ...["cup", "cups", "tbsp", "tsp", "tablespoon", "tablespoons", "teaspoon", "teaspoons", "gram", "grams", "liter", "liters"],
  ...["pound", "pounds", "lbs", "ounce", "ounces", "pinch", "dash", "can", "cans", "glass", "spoon", "slices", "slice"],
  ...["cloves", "clove", "bunch", "handful", "sprig", "sprigs", "stick", "sticks", "bottle", "pint", "quart", "head"],
]);

const CONTENT_WORD_MIN_LENGTH = 3;
const NUMBER_TOKEN = /\d+(?:[.,/]\d+)?/g;
const FRACTION_SIGNS: Readonly<Record<string, string>> = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3" };
const FRACTION_SIGN = /[½¼¾⅓⅔]/g;

const lineOf = (ingredient: Ingredient): string => `${ingredient.amount} ${ingredient.unit} ${ingredient.name}`;

/** "onions" and "onion" are one word for the comparison. The rule is rough, and both sides get it. */
const singularOf = (word: string): string =>
  word.replace(/ies$/, "y").replace(/(ch|sh|x|ss|o)es$/, "$1").replace(/([^s])s$/, "$1");

const contentWordsOf = (line: string): Set<string> =>
  new Set(
    (line.toLowerCase().match(/\p{L}+/gu) ?? [])
      .filter((word) => word.length >= CONTENT_WORD_MIN_LENGTH && !NON_CONTENT_WORDS.has(word))
      .map(singularOf),
  );

/** The part of a name that says what the ingredient is: the words before the first comma or bracket. */
const headOf = (name: string): string => name.split(/[,(]/)[0] ?? name;

const numbersOf = (line: string): string =>
  (line.replace(FRACTION_SIGN, (sign) => ` ${FRACTION_SIGNS[sign] ?? sign}`).match(NUMBER_TOKEN) ?? []).sort().join(" ");

const sharedWords = (left: ReadonlySet<string>, right: ReadonlySet<string>): number =>
  [...left].filter((word) => right.has(word)).length;

/**
 * Compares the ingredient lists by the words of each line. A line of the
 * revision goes with the unused line of the original that shares the most
 * words with it. A line that shares no word with a free line is new.
 *
 * Two lines that go together can still be different ingredients: "guanciale,
 * cubed" and "bacon, cubed" share a word. So a word in the head of the new
 * name that the old line does not have is a change. A preparation that the
 * editor adds after a comma, and a note that the editor cuts, are not.
 */
const diffIngredients = (before: readonly Ingredient[], after: readonly Ingredient[]): string[] => {
  const originals = before.map((ingredient) => ({ line: lineOf(ingredient), words: contentWordsOf(lineOf(ingredient)), used: false }));
  const added: string[] = [];
  const changed: string[] = [];
  for (const ingredient of after) {
    const line = lineOf(ingredient);
    const words = contentWordsOf(line);
    const match = originals
      .filter((original) => !original.used)
      .map((original) => ({ original, shared: sharedWords(words, original.words) }))
      .filter((candidate) => candidate.shared > 0)
      .sort((left, right) => right.shared - left.shared)[0]?.original;
    if (match === undefined) {
      added.push(`new ingredient: ${line}`);
      continue;
    }
    match.used = true;
    const matchWords = match.words;
    const isOtherIngredient = [...contentWordsOf(headOf(ingredient.name))].some((word) => !matchWords.has(word));
    if (isOtherIngredient) changed.push(`ingredient: ${match.line} to ${line}`);
    else if (numbersOf(match.line) !== numbersOf(line)) changed.push(`amount: ${match.line} to ${line}`);
  }
  const removed = originals.filter((original) => !original.used).map((original) => `removed ingredient: ${original.line}`);
  return [...added, ...removed, ...changed];
};

export const diffRecipes = (before: RevisedRecipe, after: RevisedRecipe): RecipeDiff => ({
  stepsChanged: before.steps.length !== after.steps.length || before.steps.some((step, index) => step !== after.steps[index]),
  descriptionChanged: before.description !== after.description,
  contentChanges: [
    ...(before.name === after.name ? [] : [`name: ${before.name} to ${after.name}`]),
    ...NUMBER_FIELDS.filter((field) => before[field] !== after[field]).map(
      (field) => `${field}: ${before[field]} to ${after[field]}`,
    ),
    ...diffIngredients(before.ingredients, after.ingredients),
  ],
});

// ---------------------------------------------------------------------------
// The check of a revision
// ---------------------------------------------------------------------------

export const CHECK_PROBLEM_KINDS = [
  "changed_dish",
  "undeclared_change",
  "invented_fact",
  "lost_information",
  "new_defect",
  "excluded_ingredient",
] as const;
export type CheckProblemKind = (typeof CHECK_PROBLEM_KINDS)[number];

export const CHECK_VERDICTS = ["accept", "review", "reject"] as const;
export type CheckVerdict = (typeof CHECK_VERDICTS)[number];

export interface CheckProblem {
  readonly kind: CheckProblemKind;
  readonly detail: string;
}

export interface CheckReport {
  readonly sameDish: boolean;
  readonly problems: readonly CheckProblem[];
  readonly verdict: CheckVerdict;
}

const isCheckProblemKind = isOneOf(CHECK_PROBLEM_KINDS);
const isCheckVerdict = isOneOf(CHECK_VERDICTS);

const parseCheckProblem = (value: unknown): CheckProblem | undefined => {
  if (!isRecord(value)) return undefined;
  const { kind, detail } = value;
  if (!isCheckProblemKind(kind) || typeof detail !== "string") return undefined;
  return { kind, detail };
};

/** Reads the answer of the check call. `undefined` when it does not have the agreed shape. */
export const parseCheckReport = (value: unknown): CheckReport | undefined => {
  if (!isRecord(value)) return undefined;
  const problems = parseList(value.problems, parseCheckProblem);
  const { sameDish, verdict } = value;
  if (problems === undefined || typeof sameDish !== "boolean" || !isCheckVerdict(verdict)) return undefined;
  return { sameDish, problems, verdict };
};

/**
 * auto: the revision can go to the catalog as it is.
 * review: a person reads it first.
 * rejected: the catalog keeps the original.
 */
export type Tier = "auto" | "review" | "rejected";

/**
 * The declared changes that a person reads, each with its name in the report:
 * the ingredient list, an amount, a time, the servings, and a heat, a time, or
 * a technique of the author that the editor changed. A detail that the editor
 * added from standard practice (`added_detail`) is for the check.
 */
const SUBSTANCE_LABELS: ReadonlyMap<ChangeKind, string> = new Map<ChangeKind, string>([
  ["substitution", "substitutions"],
  ["estimated_quantity", "estimated amounts"],
  ["changed_quantity", "changed amounts"],
  ["changed_method", "changed methods"],
  ["changed_time_or_servings", "changed times or servings"],
  ["added_ingredient", "added ingredients"],
  ["removed_ingredient", "removed ingredients"],
]);

/** True for a declared change that a person reads. */
export const isSubstanceChange = (change: DeclaredChange): boolean => SUBSTANCE_LABELS.has(change.kind);

/**
 * Why a person reads a revision. The list is empty only when three readers
 * agree that the revision changes wording and nothing else: the comparison of
 * the two texts, the editor's own list of changes, and the check. A repair
 * that the editor left open (`unresolved`) is a reason too: only the owner can close it.
 */
export const reviewReasonsOf = (
  diff: RecipeDiff,
  check: CheckReport,
  remainingExcluded: readonly ExcludedTerm[],
  declared: readonly DeclaredChange[] = [],
  unresolved: readonly string[] = [],
): string[] => {
  const countOf = (kind: ChangeKind): number => declared.filter((change) => change.kind === kind).length;
  const declaredSubstance = [...SUBSTANCE_LABELS].filter(([kind]) => countOf(kind) > 0).map(([kind, label]) => `${label}: ${countOf(kind)}`);
  const excluded = remainingExcluded.filter((found) => !found.trace).map((found) => found.term);
  const problemCount = check.problems.length;
  // The check can ask for a reading of a declared change and list no problem.
  const checkReason = problemCount === 0 ? "check: asks for a reading" : `check: ${problemCount} ${problemCount === 1 ? "problem" : "problems"}`;
  return [
    ...declaredSubstance,
    // With no declared change of substance, a change that the comparison sees is one that the editor did not name.
    ...(declaredSubstance.length === 0 && diff.contentChanges.length > 0 ? [`undeclared changes: ${diff.contentChanges.length}`] : []),
    ...(check.verdict === "review" ? [checkReason] : []),
    ...(excluded.length > 0 ? [`excluded words: ${excluded.join(", ")}`] : []),
    ...(unresolved.length > 0 ? [`open points: ${unresolved.length}`] : []),
  ];
};

/** The order in which a person reads the revisions of tier `review`: the ones most likely to need a decision first. */
export const REVIEW_GROUPS = ["check", "substitution", "open", "substance"] as const;
export type ReviewGroup = (typeof REVIEW_GROUPS)[number];

/**
 * The first reason for which a person reads a revision:
 *   check: the check found a problem or asks for a reading;
 *   substitution: an ingredient that the owner does not publish was replaced, or one remains;
 *   open: the editor left a repair for the owner;
 *   substance: an estimate, a new line, or a changed value, and the check accepted it.
 * `undefined` for a revision that changes wording only.
 */
export const reviewGroupOf = (
  diff: RecipeDiff,
  check: CheckReport,
  remainingExcluded: readonly ExcludedTerm[],
  declared: readonly DeclaredChange[] = [],
  unresolved: readonly string[] = [],
): ReviewGroup | undefined => {
  if (reviewReasonsOf(diff, check, remainingExcluded, declared, unresolved).length === 0) return undefined;
  if (check.verdict === "review") return "check";
  const touchesExcluded = declared.some((change) => change.kind === "substitution") || remainingExcluded.some((found) => !found.trace);
  if (touchesExcluded) return "substitution";
  return unresolved.length > 0 ? "open" : "substance";
};

/**
 * The lines of `before` that `after` lacks, and the lines of `after` that
 * `before` lacks. A reader of a revision sees what changed and skips the rest.
 */
export const changedLinesOf = (before: readonly string[], after: readonly string[]): { removed: string[]; added: string[] } => {
  const inBefore = new Set(before);
  const inAfter = new Set(after);
  return { removed: before.filter((line) => !inAfter.has(line)), added: after.filter((line) => !inBefore.has(line)) };
};

/** `rejected` when the catalog keeps the original, `review` when `reviewReasonsOf` gives a reason, else `auto`. */
export const tierOf = (
  diff: RecipeDiff,
  check: CheckReport,
  validationErrors: readonly string[],
  remainingExcluded: readonly ExcludedTerm[],
  declared: readonly DeclaredChange[] = [],
  unresolved: readonly string[] = [],
): Tier => {
  if (validationErrors.length > 0 || check.verdict === "reject" || !check.sameDish) return "rejected";
  return reviewReasonsOf(diff, check, remainingExcluded, declared, unresolved).length > 0 ? "review" : "auto";
};

// ---------------------------------------------------------------------------
// The standing of an edit, and its second edit
// ---------------------------------------------------------------------------

/** Where one checked edit stands: its tier, why a person reads it, and in which group. */
export interface Evaluation {
  readonly tier: Tier;
  readonly reviewReasons: readonly string[];
  readonly reviewGroup?: ReviewGroup;
}

export const evaluationOf = (
  diff: RecipeDiff,
  check: CheckReport,
  validationErrors: readonly string[],
  remainingExcluded: readonly ExcludedTerm[],
  declared: readonly DeclaredChange[] = [],
  unresolved: readonly string[] = [],
): Evaluation => ({
  tier: tierOf(diff, check, validationErrors, remainingExcluded, declared, unresolved),
  reviewReasons: reviewReasonsOf(diff, check, remainingExcluded, declared, unresolved),
  reviewGroup: reviewGroupOf(diff, check, remainingExcluded, declared, unresolved),
});

/**
 * A problem that a person found in an edit that the check accepted. The edit
 * goes to a person, in the group of the edits with a problem. A refused edit
 * stays refused.
 */
export const withProblemByHand = (evaluation: Evaluation, problem: string | undefined): Evaluation => {
  if (problem === undefined) return evaluation;
  return {
    tier: evaluation.tier === "rejected" ? "rejected" : "review",
    reviewReasons: [`a person found a problem: ${problem}`, ...evaluation.reviewReasons],
    reviewGroup: "check",
  };
};

const CHANGED_DISH: CheckProblemKind = "changed_dish";

/**
 * What the editor is told before the second edit: each problem of the check,
 * each field that the site refuses, and the problem that a person found. An
 * empty list means that the edit gets no second edit. A check that asks for a
 * reading and names no problem gives the editor nothing to repair.
 */
export const repairFindingsOf = (
  check: CheckReport,
  validationErrors: readonly string[],
  problemByHand: string | undefined,
): string[] => {
  const namesTheDish = check.problems.some((problem) => problem.kind === CHANGED_DISH);
  return [
    ...check.problems.map((problem) => `${problem.kind}: ${problem.detail}`),
    ...(!check.sameDish && !namesTheDish ? [`${CHANGED_DISH}: the edit is not the same dish as the original`] : []),
    ...validationErrors.map((error) => `the site refuses the edit: ${error}`),
    ...(problemByHand !== undefined ? [`a person who read the edit: ${problemByHand}`] : []),
  ];
};

/** The standings of an edit, from the worst to the best. */
const STANDINGS = ["refused", "problem", "accepted", "wording"] as const;
type Standing = (typeof STANDINGS)[number];

const standingOf = (evaluation: Evaluation): Standing => {
  if (evaluation.tier === "rejected") return "refused";
  if (evaluation.tier === "auto") return "wording";
  return evaluation.reviewGroup === "check" ? "problem" : "accepted";
};

/**
 * True when the second edit takes the place of the first. An edit that stands
 * as well as the first takes its place too: it answers the problems of the
 * first, and its check is the newer one. A second edit that stands worse is
 * dropped.
 */
export const prefersSecondEdit = (first: Evaluation, second: Evaluation): boolean =>
  STANDINGS.indexOf(standingOf(second)) >= STANDINGS.indexOf(standingOf(first));

// ---------------------------------------------------------------------------
// A snapshot of the catalog, and the mark of a finished piece of work
// ---------------------------------------------------------------------------

/** Reads one recipe of a snapshot file. `undefined` when a field that the pass reads is absent. */
export const parseCatalogRecipe = (value: unknown): CatalogRecipe | undefined => {
  if (!isRecord(value)) return undefined;
  const revisable = parseRevisedRecipe(value);
  const { recipeId, cuisine } = value;
  if (revisable === undefined || typeof recipeId !== "string" || typeof cuisine !== "string") return undefined;
  if (value.dietary === undefined) return { recipeId, cuisine, ...revisable };
  const dietary = parseList(value.dietary, parseText);
  return dietary === undefined ? undefined : { recipeId, cuisine, ...revisable, dietary };
};

/**
 * The content of a recipe in a fixed order, for `hashOf`. It has no id, so the
 * same text under two ids gives the same hash. A revision has no cuisine and
 * no dietary tags.
 */
export const contentOf = (
  recipe: RevisedRecipe & { readonly cuisine?: string; readonly dietary?: readonly string[] },
): readonly unknown[] => [
  recipe.name,
  recipe.cuisine ?? "",
  recipe.description,
  recipe.prepTimeMinutes,
  recipe.cookTimeMinutes,
  recipe.servings,
  recipe.ingredients.map((ingredient) => [ingredient.amount, ingredient.unit, ingredient.name]),
  recipe.steps,
  recipe.dietary ?? [],
];

const HASH_LENGTH = 16;

/**
 * A short hash of a JSON value. A result file keeps the hash of what the model
 * read (the recipe, the prompt, the model id), so a second run calls the model
 * only for a recipe whose input changed.
 */
export const hashOf = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, HASH_LENGTH);
