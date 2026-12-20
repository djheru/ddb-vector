import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RecipeInput } from "../../functions/shared/types";
import {
  createSeedApi,
  LIST_MAX_PAGES,
  LIST_PAGE_SIZE,
  parseSeedFile,
  SEED_CONCURRENCY,
  SEED_RETRY_PAUSE_MS,
  seedCatalog,
} from "../../scripts/seeding";
import type { CreateOutcome, GraphqlSend, SeedPorts } from "../../scripts/seeding";

const SEED_FILE = "scripts/data/catalog.json";

const recipeNamed = (name: string): RecipeInput => ({
  name,
  cuisine: "italian",
  dietary: [],
  prepTimeMinutes: 10,
  cookTimeMinutes: 20,
  servings: 4,
  description: "A plain dish for a test.",
  ingredients: [{ name: "flour", amount: "2", unit: "cups" }],
  steps: ["Mix the dough."],
});

const recipesNamed = (...names: string[]): RecipeInput[] => names.map(recipeNamed);

const REFUSED: CreateOutcome = { kind: "refused", reason: "InternalError: Internal server error" };

interface FakeStageOptions {
  existing?: string[];
  /** The answers of the API for one recipe name, in order. No entry means "created". */
  answers?: Record<string, (CreateOutcome | Error)[]>;
  listError?: Error;
}

const fakeStage = (options: FakeStageOptions = {}) => {
  const queues = new Map(Object.entries(options.answers ?? {}));
  const attempts: string[] = [];
  const pauses: number[] = [];
  const lines: string[] = [];
  let inFlight = 0;
  let mostInFlight = 0;
  const ports: SeedPorts = {
    listRecipeNames: async () => {
      if (options.listError) throw options.listError;
      return options.existing ?? [];
    },
    createRecipe: async (recipe) => {
      attempts.push(recipe.name);
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      // The other creates of the same batch start before this one ends.
      await Promise.resolve();
      inFlight -= 1;
      const answer = queues.get(recipe.name)?.shift();
      if (answer instanceof Error) throw answer;
      return answer ?? { kind: "created", recipeId: `id-of-${recipe.name}` };
    },
    pause: async (milliseconds) => {
      pauses.push(milliseconds);
    },
    report: (line) => {
      lines.push(line);
    },
  };
  return { ports, attempts, pauses, lines, mostInFlight: () => mostInFlight };
};

describe("parseSeedFile", () => {
  it("gives the recipes of a valid file", () => {
    const recipes = recipesNamed("Focaccia", "Minestrone");

    expect(parseSeedFile(JSON.stringify(recipes))).toEqual({ ok: true, recipes });
  });

  it("refuses text that is not JSON", () => {
    const result = parseSeedFile("[{ not json");

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toEqual([expect.stringContaining("not valid JSON")]);
  });

  it("refuses a file that is not a list", () => {
    const result = parseSeedFile(JSON.stringify({ recipes: recipesNamed("Focaccia") }));

    expect(result).toEqual({ ok: false, errors: ["seed file: must be a list of recipes"] });
  });

  it("refuses a list with no recipe", () => {
    expect(parseSeedFile("[]")).toEqual({ ok: false, errors: ["seed file: holds no recipe"] });
  });

  it("names the record and the field of an invalid recipe", () => {
    const invalid = { ...recipeNamed("Minestrone"), ingredients: [{ name: "beans", unit: "cups" }] };
    const result = parseSeedFile(JSON.stringify([recipeNamed("Focaccia"), invalid]));

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toEqual([
      expect.stringMatching(/^recipes\[1\] \(Minestrone\): ingredients\[0\]\.amount: /),
    ]);
  });

  it("refuses a name that the file holds two times, in any letter case", () => {
    const result = parseSeedFile(JSON.stringify(recipesNamed("Focaccia", "Minestrone", "focaccia")));

    expect(result).toEqual({
      ok: false,
      errors: ['recipes[2] (focaccia): name: recipes[0] has the same name'],
    });
  });

  it("accepts the seed file of the repository", () => {
    const result = parseSeedFile(readFileSync(SEED_FILE, "utf8"));

    expect(result.ok ? [] : result.errors).toEqual([]);
  });
});

describe("seedCatalog", () => {
  it("creates each recipe of the seed in a stage that holds none", async () => {
    const stage = fakeStage();

    const report = await seedCatalog(recipesNamed("Focaccia", "Minestrone", "Ribollita"), stage.ports);

    expect(stage.attempts).toEqual(["Focaccia", "Minestrone", "Ribollita"]);
    expect(report).toEqual({
      inSeed: 3,
      alreadyInStage: 0,
      created: 3,
      retried: [],
      failed: [],
      notAttempted: 0,
    });
  });

  it("skips a recipe whose name the stage holds, in any letter case", async () => {
    const stage = fakeStage({ existing: ["focaccia", "Tiramisu"] });

    const report = await seedCatalog(recipesNamed("Focaccia", "Minestrone"), stage.ports);

    expect(stage.attempts).toEqual(["Minestrone"]);
    expect(report).toMatchObject({ inSeed: 2, alreadyInStage: 1, created: 1 });
  });

  it("runs SEED_CONCURRENCY creates at one time, and no more", async () => {
    const stage = fakeStage();
    const names = Array.from({ length: SEED_CONCURRENCY * 3 + 1 }, (_, index) => `Dish ${index}`);

    const report = await seedCatalog(recipesNamed(...names), stage.ports);

    expect(report.created).toBe(names.length);
    expect(stage.mostInFlight()).toBe(SEED_CONCURRENCY);
  });

  it("sends a refused create again one time, after a pause", async () => {
    const stage = fakeStage({ answers: { Minestrone: [REFUSED] } });

    const report = await seedCatalog(recipesNamed("Focaccia", "Minestrone"), stage.ports);

    expect(stage.attempts.filter((name) => name === "Minestrone")).toHaveLength(2);
    expect(stage.pauses).toEqual([SEED_RETRY_PAUSE_MS]);
    expect(report).toMatchObject({ created: 2, retried: ["Minestrone"], failed: [] });
  });

  it("reports a recipe that the API refuses two times and goes on with the others", async () => {
    const stage = fakeStage({ answers: { "Dish 1": [REFUSED, REFUSED] } });
    const names = Array.from({ length: SEED_CONCURRENCY + 2 }, (_, index) => `Dish ${index}`);

    const report = await seedCatalog(recipesNamed(...names), stage.ports);

    expect(report).toMatchObject({
      created: names.length - 1,
      failed: [{ name: "Dish 1", reason: REFUSED.reason }],
      notAttempted: 0,
    });
    expect(stage.lines).toContain(`FAIL Dish 1: ${REFUSED.reason}`);
  });

  it("does not send a create again when no answer came", async () => {
    const stage = fakeStage({ answers: { Minestrone: [new Error("socket hang up")] } });

    const report = await seedCatalog(recipesNamed("Focaccia", "Minestrone"), stage.ports);

    expect(stage.attempts.filter((name) => name === "Minestrone")).toHaveLength(1);
    expect(stage.pauses).toEqual([]);
    expect(report).toMatchObject({
      created: 1,
      retried: [],
      failed: [{ name: "Minestrone", reason: "no answer (socket hang up)" }],
    });
  });

  it("stops when every create of a batch fails", async () => {
    const names = Array.from({ length: SEED_CONCURRENCY * 2 + 1 }, (_, index) => `Dish ${index}`);
    const firstBatch = names.slice(0, SEED_CONCURRENCY);
    const stage = fakeStage({
      answers: Object.fromEntries(firstBatch.map((name) => [name, [REFUSED, REFUSED]])),
    });

    const report = await seedCatalog(recipesNamed(...names), stage.ports);

    expect(new Set(stage.attempts)).toEqual(new Set(firstBatch));
    expect(report).toMatchObject({
      created: 0,
      notAttempted: names.length - SEED_CONCURRENCY,
    });
    expect(report.failed.map((failure) => failure.name)).toEqual(firstBatch);
  });

  it("creates nothing when the list of the stage fails", async () => {
    const stage = fakeStage({ listError: new Error("UnauthorizedException: bad key") });

    await expect(seedCatalog(recipesNamed("Focaccia"), stage.ports)).rejects.toThrow(
      "UnauthorizedException: bad key",
    );
    expect(stage.attempts).toEqual([]);
  });

  it("gives one line for each created recipe", async () => {
    const stage = fakeStage();

    await seedCatalog(recipesNamed("Focaccia"), stage.ports);

    expect(stage.lines).toEqual(["Created Focaccia (italian) -> id-of-Focaccia"]);
  });
});

describe("createSeedApi", () => {
  const sendWith = (answers: unknown[]) => {
    const requests: { query: string; variables: Record<string, unknown> }[] = [];
    const send: GraphqlSend = async (query, variables) => {
      requests.push({ query, variables });
      const answer = answers[Math.min(requests.length, answers.length) - 1];
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return { send, requests };
  };

  const page = (names: string[], nextCursor: string | null) => ({
    data: { listRecipes: { items: names.map((name) => ({ name })), nextCursor } },
  });

  it("reads every page of the list", async () => {
    const { send, requests } = sendWith([page(["Focaccia"], "cursor-1"), page(["Minestrone"], null)]);

    const names = await createSeedApi(send).listRecipeNames();

    expect(names).toEqual(["Focaccia", "Minestrone"]);
    expect(requests.map((request) => request.variables)).toEqual([
      { pageSize: LIST_PAGE_SIZE },
      { pageSize: LIST_PAGE_SIZE, cursor: "cursor-1" },
    ]);
    expect(requests[0]?.query).toContain("listRecipes");
  });

  it("fails when the list answer has an error", async () => {
    const { send } = sendWith([
      { data: null, errors: [{ errorType: "UnauthorizedException", message: "bad key" }] },
    ]);

    await expect(createSeedApi(send).listRecipeNames()).rejects.toThrow(
      "The list of the stage failed: UnauthorizedException: bad key",
    );
  });

  it("stops a list that does not end", async () => {
    const { send, requests } = sendWith([page(["Focaccia"], "again")]);

    await expect(createSeedApi(send).listRecipeNames()).rejects.toThrow(
      `The list of the stage has more than ${LIST_MAX_PAGES} pages`,
    );
    expect(requests).toHaveLength(LIST_MAX_PAGES);
  });

  it("gives the id of a created recipe", async () => {
    const { send, requests } = sendWith([{ data: { createRecipe: { recipeId: "r-1" } } }]);
    const recipe = recipeNamed("Focaccia");

    const outcome = await createSeedApi(send).createRecipe(recipe);

    expect(outcome).toEqual({ kind: "created", recipeId: "r-1" });
    expect(requests[0]?.variables).toEqual({ input: recipe });
    expect(requests[0]?.query).toContain("createRecipe");
  });

  it("gives the error type and the message of a refused create", async () => {
    const { send } = sendWith([
      {
        data: { createRecipe: null },
        errors: [{ errorType: "InternalError", message: "Internal server error" }],
      },
    ]);

    const outcome = await createSeedApi(send).createRecipe(recipeNamed("Focaccia"));

    expect(outcome).toEqual({ kind: "refused", reason: "InternalError: Internal server error" });
  });

  it("gives an unknown result for an answer with no id and no error", async () => {
    const { send } = sendWith([{ data: { createRecipe: null } }]);

    const outcome = await createSeedApi(send).createRecipe(recipeNamed("Focaccia"));

    expect(outcome).toEqual({ kind: "unknown", reason: "the answer holds no recipe id and no error" });
  });
});
