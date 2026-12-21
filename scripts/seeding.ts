/**
 * The rules of the seeder (`scripts/seed.ts`): read a seed file, and create in
 * a stage each recipe of the file that the stage does not hold.
 *
 * The name of a recipe is its identity in a seed, without regard to letter
 * case. A second run creates only the recipes that the first run did not.
 */
import { isRecord, validateRecipeInput } from "../functions/shared/types";
import type { RecipeInput } from "../functions/shared/types";

// Each create calls Bedrock for the embedding, and Bedrock throttles that call
// at 4 concurrent creates. At 3, about 1 create in 70 still fails.
export const SEED_CONCURRENCY = 3;
// The pause before the one retry of a refused create.
export const SEED_RETRY_PAUSE_MS = 3_000;
// The largest page that the list accepts.
export const LIST_PAGE_SIZE = 50;
// 200 pages are 10 000 recipes. A list that is longer does not end.
export const LIST_MAX_PAGES = 200;

export interface SeedFileSuccess {
  ok: true;
  recipes: RecipeInput[];
}

export interface SeedFileFailure {
  ok: false;
  /** One line for each fault. A line names the record and the field. */
  errors: string[];
}

export type SeedFileResult = SeedFileSuccess | SeedFileFailure;

/**
 * The result of one create request.
 * - `refused`: the API answered with an error. It wrote nothing, because the
 *   embedding call comes before the write. The request can go again.
 * - `unknown`: no answer came. The write can be in the table or not, so the
 *   request must not go again in the same run.
 */
export type CreateOutcome =
  | { kind: "created"; recipeId: string }
  | { kind: "refused"; reason: string }
  | { kind: "unknown"; reason: string };

export interface SeedPorts {
  /** The names of all recipes of the stage. */
  listRecipeNames: () => Promise<string[]>;
  createRecipe: (recipe: RecipeInput) => Promise<CreateOutcome>;
  pause: (milliseconds: number) => Promise<void>;
  /** Receives one line for each recipe that the run created or could not create. */
  report: (line: string) => void;
}

export interface SeedFailure {
  name: string;
  reason: string;
}

export interface SeedReport {
  inSeed: number;
  alreadyInStage: number;
  created: number;
  /** The recipes whose first create the API refused. */
  retried: string[];
  failed: SeedFailure[];
  /** The recipes after the batch that stopped the run. */
  notAttempted: number;
}

/** Sends one GraphQL request and gives the parsed body of the answer. */
export type GraphqlSend = (query: string, variables: Record<string, unknown>) => Promise<unknown>;

export type SeedApi = Pick<SeedPorts, "listRecipeNames" | "createRecipe">;

/** The identity of a recipe in a seed: its name, without regard to letter case. */
export const nameKey = (name: string): string => name.trim().toLowerCase();

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Reads the text of a seed file: a JSON list of recipes in the `RecipeInput` shape. */
export const parseSeedFile = (text: string): SeedFileResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`seed file: not valid JSON (${messageOf(error)})`] };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, errors: ["seed file: must be a list of recipes"] };
  }
  if (parsed.length === 0) {
    return { ok: false, errors: ["seed file: holds no recipe"] };
  }

  const errors: string[] = [];
  const recipes: RecipeInput[] = [];
  const firstIndexByName = new Map<string, number>();
  parsed.forEach((record: unknown, index) => {
    const result = validateRecipeInput(record);
    if (!result.ok) {
      const name = isRecord(record) && typeof record.name === "string" ? record.name : "no name";
      errors.push(...result.errors.map((error) => `recipes[${index}] (${name}): ${error}`));
      return;
    }
    const key = nameKey(result.recipe.name);
    const firstIndex = firstIndexByName.get(key);
    if (firstIndex !== undefined) {
      errors.push(
        `recipes[${index}] (${result.recipe.name}): name: recipes[${firstIndex}] has the same name`,
      );
      return;
    }
    firstIndexByName.set(key, index);
    recipes.push(result.recipe);
  });

  return errors.length > 0 ? { ok: false, errors } : { ok: true, recipes };
};

interface CreateAttempt {
  recipe: RecipeInput;
  outcome: CreateOutcome;
  retried: boolean;
}

const createOnce = async (recipe: RecipeInput, ports: SeedPorts): Promise<CreateOutcome> => {
  try {
    return await ports.createRecipe(recipe);
  } catch (error) {
    return { kind: "unknown", reason: `no answer (${messageOf(error)})` };
  }
};

const createWithOneRetry = async (recipe: RecipeInput, ports: SeedPorts): Promise<CreateAttempt> => {
  const first = await createOnce(recipe, ports);
  if (first.kind !== "refused") return { recipe, outcome: first, retried: false };
  await ports.pause(SEED_RETRY_PAUSE_MS);
  return { recipe, outcome: await createOnce(recipe, ports), retried: true };
};

/**
 * Creates each recipe that the stage does not hold, `SEED_CONCURRENCY` at one
 * time. A failed recipe does not stop the run: the report lists it, and the
 * next run creates it. The run stops only when every create of one batch
 * fails, because the API or Bedrock is then not available.
 */
export const seedCatalog = async (
  recipes: readonly RecipeInput[],
  ports: SeedPorts,
): Promise<SeedReport> => {
  const inStage = new Set((await ports.listRecipeNames()).map(nameKey));
  const missing = recipes.filter((recipe) => !inStage.has(nameKey(recipe.name)));
  const report: SeedReport = {
    inSeed: recipes.length,
    alreadyInStage: recipes.length - missing.length,
    created: 0,
    retried: [],
    failed: [],
    notAttempted: 0,
  };

  for (let start = 0; start < missing.length; start += SEED_CONCURRENCY) {
    const batch = missing.slice(start, start + SEED_CONCURRENCY);
    const attempts = await Promise.all(batch.map((recipe) => createWithOneRetry(recipe, ports)));
    let createdInBatch = 0;
    for (const { recipe, outcome, retried } of attempts) {
      if (retried) report.retried.push(recipe.name);
      if (outcome.kind === "created") {
        createdInBatch += 1;
        ports.report(`Created ${recipe.name} (${recipe.cuisine}) -> ${outcome.recipeId}`);
      } else {
        report.failed.push({ name: recipe.name, reason: outcome.reason });
        ports.report(`FAIL ${recipe.name}: ${outcome.reason}`);
      }
    }
    report.created += createdInBatch;
    if (createdInBatch === 0) {
      report.notAttempted = missing.length - (start + batch.length);
      break;
    }
  }
  return report;
};

const LIST_RECIPE_NAMES_QUERY = `query ListRecipeNames($pageSize: Int, $cursor: String) {
  listRecipes(pageSize: $pageSize, cursor: $cursor) { items { name } nextCursor }
}`;

const CREATE_RECIPE_MUTATION = `mutation CreateRecipe($input: RecipeInput!) {
  createRecipe(input: $input) { recipeId message }
}`;

/** The first error of a GraphQL answer as `<errorType>: <message>`, if the answer has one. */
const graphqlErrorOf = (answer: unknown): string | undefined => {
  if (!isRecord(answer) || !Array.isArray(answer.errors)) return undefined;
  const first: unknown = answer.errors[0];
  if (!isRecord(first)) return undefined;
  const errorType = typeof first.errorType === "string" ? first.errorType : "Error";
  const message = typeof first.message === "string" ? first.message : "no message";
  return `${errorType}: ${message}`;
};

/** The value of one field of `data` in a GraphQL answer, if it is an object. */
const dataFieldOf = (answer: unknown, field: string): Record<string, unknown> | undefined => {
  if (!isRecord(answer) || !isRecord(answer.data)) return undefined;
  const value = answer.data[field];
  return isRecord(value) ? value : undefined;
};

/** The two API operations of the seeder, on the GraphQL API of a stage. */
export const createSeedApi = (send: GraphqlSend): SeedApi => ({
  listRecipeNames: async () => {
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
      const answer = await send(LIST_RECIPE_NAMES_QUERY, {
        pageSize: LIST_PAGE_SIZE,
        ...(cursor !== undefined && { cursor }),
      });
      const list = dataFieldOf(answer, "listRecipes");
      if (!list || !Array.isArray(list.items)) {
        throw new Error(
          `The list of the stage failed: ${graphqlErrorOf(answer) ?? "the answer holds no list"}`,
        );
      }
      for (const item of list.items as unknown[]) {
        if (isRecord(item) && typeof item.name === "string") names.push(item.name);
      }
      if (typeof list.nextCursor !== "string") return names;
      cursor = list.nextCursor;
    }
    throw new Error(`The list of the stage has more than ${LIST_MAX_PAGES} pages`);
  },

  createRecipe: async (recipe) => {
    const answer = await send(CREATE_RECIPE_MUTATION, { input: recipe });
    const recipeId = dataFieldOf(answer, "createRecipe")?.recipeId;
    if (typeof recipeId === "string") return { kind: "created", recipeId };
    const refusal = graphqlErrorOf(answer);
    return refusal === undefined
      ? { kind: "unknown", reason: "the answer holds no recipe id and no error" }
      : { kind: "refused", reason: refusal };
  },
});
