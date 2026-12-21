/**
 * The rules of the export (`scripts/export.ts`): read every recipe of a stage
 * through the public list, and write them as a seed file for the seeder
 * (`scripts/seed.ts`).
 *
 * A seed record holds the content of a recipe only: no id, no owner, no
 * rating, no time, no image. The records are in name order and the keys of a
 * record are in a fixed order, so an export of a stage that did not change
 * gives the same text again.
 */
import { isRecord, validateRecipeInput } from "../functions/shared/types";
import type { RecipeInput, ValidationResult } from "../functions/shared/types";
import { LIST_MAX_PAGES, LIST_PAGE_SIZE, nameKey, parseSeedFile } from "./seeding";

export const SEED_FILE_INDENT = 2;
const HTTP_OK = 200;
const OUT_FLAG = "--out=";

export interface HttpAnswer {
  status: number;
  /** The parsed JSON body. `undefined` when the body is not JSON. */
  body: unknown;
}

/** Sends one GET request to the REST API of a stage. The path starts with `/`. */
export type GetJson = (path: string) => Promise<HttpAnswer>;

export interface ExportPorts {
  /** Every recipe of the stage, as the list gives it. */
  listRecipes: () => Promise<unknown[]>;
}

export interface ExportSuccess {
  ok: true;
  /** The text of the seed file. */
  text: string;
  recipes: number;
  /** The names of the recipes that have an image in the stage. A seed record has none. */
  withImage: string[];
}

export interface ExportFailure {
  ok: false;
  /** One line for each fault. A line names the recipe and the field. */
  errors: string[];
}

export type ExportResult = ExportSuccess | ExportFailure;

export interface ExportArgumentsSuccess {
  ok: true;
  /** The file of `--out`. Absent when the command line names none. */
  out?: string;
}

export interface ExportArgumentsFailure {
  ok: false;
  error: string;
}

export type ExportArguments = ExportArgumentsSuccess | ExportArgumentsFailure;

/** The content of a recipe, with the keys in the order of the seed file. */
const seedContentOf = (recipe: RecipeInput): RecipeInput => ({
  name: recipe.name,
  cuisine: recipe.cuisine,
  ...(Array.isArray(recipe.dietary) && { dietary: [...recipe.dietary].sort() }),
  ...(typeof recipe.prepTimeMinutes === "number" && { prepTimeMinutes: recipe.prepTimeMinutes }),
  ...(typeof recipe.cookTimeMinutes === "number" && { cookTimeMinutes: recipe.cookTimeMinutes }),
  ...(typeof recipe.servings === "number" && { servings: recipe.servings }),
  description: recipe.description,
  ingredients: recipe.ingredients.map(({ name, amount, unit }) => ({ name, amount, unit })),
  steps: [...recipe.steps],
});

/**
 * The seed record of one recipe of a stage. The validator is the validator of
 * the API, so the seeder can create each record that this function gives. A
 * seed record has no image, so the image key of the stage is not checked.
 */
export const seedRecordOf = (stored: unknown): ValidationResult => {
  const content = isRecord(stored) ? { ...stored, imageKey: undefined } : stored;
  const result = validateRecipeInput(content);
  return result.ok ? { ok: true, recipe: seedContentOf(result.recipe) } : result;
};

// The order of the UTF-16 code units. It does not change with the locale of the machine.
const byName = (first: RecipeInput, second: RecipeInput): number => {
  if (first.name < second.name) return -1;
  return first.name > second.name ? 1 : 0;
};

/** The text of a seed file: a JSON list in name order, with a new line at the end. */
export const seedFileTextOf = (recipes: readonly RecipeInput[]): string =>
  `${JSON.stringify(recipes.map(seedContentOf).sort(byName), null, SEED_FILE_INDENT)}\n`;

/** The name and the id of a stored recipe, for an error line. */
const labelOf = (stored: unknown): string => {
  if (!isRecord(stored)) return "no name";
  const name = typeof stored.name === "string" ? stored.name : "no name";
  return typeof stored.recipeId === "string" ? `${name} (${stored.recipeId})` : name;
};

/**
 * Reads every recipe of the stage and gives the text of a seed file. It gives
 * no text when the seeder would refuse a record: a recipe that the validator
 * refuses, or a name that the stage holds two times (the name is the identity
 * of a recipe in a seed).
 */
export const exportCatalog = async (ports: ExportPorts): Promise<ExportResult> => {
  const stored = await ports.listRecipes();
  if (stored.length === 0) return { ok: false, errors: ["The stage holds no recipe"] };

  const errors: string[] = [];
  const recipes: RecipeInput[] = [];
  const withImage: string[] = [];
  const firstLabelByName = new Map<string, string>();
  for (const record of stored) {
    const label = labelOf(record);
    const result = seedRecordOf(record);
    if (!result.ok) {
      errors.push(...result.errors.map((error) => `${label}: ${error}`));
      continue;
    }
    const key = nameKey(result.recipe.name);
    const firstLabel = firstLabelByName.get(key);
    if (firstLabel !== undefined) {
      errors.push(`${label}: name: ${firstLabel} has the same name`);
      continue;
    }
    firstLabelByName.set(key, label);
    recipes.push(result.recipe);
    if (isRecord(record) && typeof record.imageKey === "string") withImage.push(result.recipe.name);
  }
  if (errors.length > 0) return { ok: false, errors };

  // The seeder reads its file with parseSeedFile. A text that it refuses is not a seed file.
  const text = seedFileTextOf(recipes);
  const seedFile = parseSeedFile(text);
  if (!seedFile.ok) return { ok: false, errors: seedFile.errors };
  return { ok: true, text, recipes: recipes.length, withImage };
};

/** The error text of an answer. A handler answers `{ error }`, and API Gateway answers `{ message }`. */
const errorTextOf = (body: unknown): string | undefined => {
  if (!isRecord(body)) return undefined;
  if (typeof body.error === "string") return body.error;
  return typeof body.message === "string" ? body.message : undefined;
};

/** The one API operation of the export: the public list (`GET /recipes`) of a stage. */
export const createExportApi = (getJson: GetJson): ExportPorts => ({
  listRecipes: async () => {
    const recipes: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
      const cursorParameter = cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`;
      const { status, body } = await getJson(`/recipes?pageSize=${LIST_PAGE_SIZE}${cursorParameter}`);
      if (status !== HTTP_OK || !isRecord(body) || !Array.isArray(body.items)) {
        const reason =
          status === HTTP_OK ? "the answer holds no list" : (errorTextOf(body) ?? "no error text");
        throw new Error(`The list of the stage failed: HTTP ${status}: ${reason}`);
      }
      recipes.push(...(body.items as unknown[]));
      if (typeof body.nextCursor !== "string") return recipes;
      cursor = body.nextCursor;
    }
    throw new Error(`The list of the stage has more than ${LIST_MAX_PAGES} pages`);
  },
});

/** Reads the arguments of the command line. The one argument is `--out=<file>`. */
export const parseExportArguments = (args: readonly string[]): ExportArguments => {
  let out: string | undefined;
  for (const argument of args) {
    if (!argument.startsWith(OUT_FLAG)) return { ok: false, error: `Unknown argument ${argument}` };
    out = argument.slice(OUT_FLAG.length);
    if (out === "") return { ok: false, error: "--out needs a file" };
  }
  return out === undefined ? { ok: true } : { ok: true, out };
};
