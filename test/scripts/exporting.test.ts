import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RecipeInput } from "../../functions/shared/types";
import {
  createExportApi,
  exportCatalog,
  parseExportArguments,
  seedFileTextOf,
  seedRecordOf,
} from "../../scripts/exporting";
import type { GetJson, HttpAnswer } from "../../scripts/exporting";
import { LIST_MAX_PAGES, LIST_PAGE_SIZE, parseSeedFile } from "../../scripts/seeding";

const SEED_FILE = "scripts/data/catalog.json";
const SEED_RECORD_KEYS = [
  "name",
  "cuisine",
  "dietary",
  "prepTimeMinutes",
  "cookTimeMinutes",
  "servings",
  "description",
  "ingredients",
  "steps",
];
const INGREDIENT_KEYS = ["name", "amount", "unit"];

const contentOf = (name: string): RecipeInput => ({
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

/** A recipe as the list of a stage gives it. The keys are not in the order of the seed file. */
const storedRecipe = (name: string, changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  recipeId: `id-of-${name}`,
  ownerId: "user-1",
  ownerName: "Dana",
  steps: ["Mix the dough."],
  ingredients: [{ unit: "cups", amount: "2", name: "flour" }],
  description: "A plain dish for a test.",
  servings: 4,
  cookTimeMinutes: 20,
  prepTimeMinutes: 10,
  dietary: [],
  cuisine: "italian",
  name,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
  ratingCount: 2,
  ratingAverage: 4.5,
  ...changes,
});

const stageWith = (...recipes: unknown[]) => ({ listRecipes: async () => recipes });

describe("seedRecordOf", () => {
  it("keeps the content of a recipe and nothing else", () => {
    const result = seedRecordOf(storedRecipe("Focaccia", { imageKey: "uploads/user-1/a.jpg" }));

    expect(result).toEqual({ ok: true, recipe: contentOf("Focaccia") });
  });

  it("puts the keys in the order of the seed file", () => {
    const result = seedRecordOf(storedRecipe("Focaccia"));

    expect(result.ok ? Object.keys(result.recipe) : []).toEqual(SEED_RECORD_KEYS);
    expect(result.ok ? Object.keys(result.recipe.ingredients[0] ?? {}) : []).toEqual(INGREDIENT_KEYS);
  });

  it("sorts the dietary tags", () => {
    const result = seedRecordOf(storedRecipe("Focaccia", { dietary: ["vegetarian", "dairy-free"] }));

    expect(result.ok ? result.recipe.dietary : []).toEqual(["dairy-free", "vegetarian"]);
  });

  it("names the fault of a recipe that the API would refuse", () => {
    const result = seedRecordOf(storedRecipe("Focaccia", { steps: [] }));

    expect(result.ok ? [] : result.errors).toEqual([expect.stringMatching(/^steps: /)]);
  });

  it("refuses a value that is not an object", () => {
    expect(seedRecordOf("Focaccia").ok).toBe(false);
  });
});

describe("seedFileTextOf", () => {
  it("writes the recipes in name order, with an indent of 2 and a new line at the end", () => {
    const text = seedFileTextOf([contentOf("Minestrone"), contentOf("Focaccia")]);

    expect(text).toBe(`${JSON.stringify([contentOf("Focaccia"), contentOf("Minestrone")], null, 2)}\n`);
  });

  // An export of a stage that did not change must give the seed file again,
  // byte for byte. A difference in a later export is then a change of a recipe.
  it("writes the seed file of the repository again with no change", () => {
    const text = readFileSync(SEED_FILE, "utf8");
    const seedFile = parseSeedFile(text);

    expect(seedFileTextOf(seedFile.ok ? seedFile.recipes : [])).toBe(text);
  });
});

describe("exportCatalog", () => {
  it("gives the text of a seed file with every recipe of the stage", async () => {
    const result = await exportCatalog(stageWith(storedRecipe("Minestrone"), storedRecipe("Focaccia")));

    expect(result).toEqual({
      ok: true,
      text: seedFileTextOf([contentOf("Focaccia"), contentOf("Minestrone")]),
      recipes: 2,
      withImage: [],
    });
    expect(parseSeedFile(result.ok ? result.text : "")).toEqual({
      ok: true,
      recipes: [contentOf("Focaccia"), contentOf("Minestrone")],
    });
  });

  it("names each recipe whose image the seed file cannot carry", async () => {
    const withImage = storedRecipe("Focaccia", { imageKey: "uploads/user-1/a.jpg" });

    const result = await exportCatalog(stageWith(storedRecipe("Minestrone"), withImage));

    expect(result.ok ? result.withImage : undefined).toEqual(["Focaccia"]);
  });

  it("gives no text when the stage holds a recipe that the seeder would refuse", async () => {
    const invalid = storedRecipe("Minestrone", { steps: [] });

    const result = await exportCatalog(stageWith(storedRecipe("Focaccia"), invalid));

    expect(result).toEqual({
      ok: false,
      errors: [expect.stringMatching(/^Minestrone \(id-of-Minestrone\): steps: /)],
    });
  });

  it("gives no text when the stage holds one name two times, in any letter case", async () => {
    const result = await exportCatalog(
      stageWith(storedRecipe("Focaccia"), storedRecipe("Minestrone"), storedRecipe("focaccia")),
    );

    expect(result).toEqual({
      ok: false,
      errors: ["focaccia (id-of-focaccia): name: Focaccia (id-of-Focaccia) has the same name"],
    });
  });

  it("gives no text for a stage with no recipe", async () => {
    expect(await exportCatalog(stageWith())).toEqual({
      ok: false,
      errors: ["The stage holds no recipe"],
    });
  });
});

describe("createExportApi", () => {
  const getJsonWith = (answers: HttpAnswer[]) => {
    const paths: string[] = [];
    const getJson: GetJson = async (path) => {
      paths.push(path);
      return answers[Math.min(paths.length, answers.length) - 1] ?? { status: 0, body: undefined };
    };
    return { getJson, paths };
  };

  const page = (names: string[], nextCursor?: string): HttpAnswer => ({
    status: 200,
    body: { items: names.map((name) => storedRecipe(name)), ...(nextCursor !== undefined && { nextCursor }) },
  });

  it("reads every page of the list", async () => {
    const { getJson, paths } = getJsonWith([page(["Focaccia"], "cursor 1/+"), page(["Minestrone"])]);

    const recipes = await createExportApi(getJson).listRecipes();

    expect(recipes).toEqual([storedRecipe("Focaccia"), storedRecipe("Minestrone")]);
    expect(paths).toEqual([
      `/recipes?pageSize=${LIST_PAGE_SIZE}`,
      `/recipes?pageSize=${LIST_PAGE_SIZE}&cursor=cursor%201%2F%2B`,
    ]);
  });

  it("fails when the list answers with an error", async () => {
    const { getJson } = getJsonWith([{ status: 500, body: { error: "Internal server error" } }]);

    await expect(createExportApi(getJson).listRecipes()).rejects.toThrow(
      "The list of the stage failed: HTTP 500: Internal server error",
    );
  });

  it("fails when the answer holds no list", async () => {
    const { getJson } = getJsonWith([{ status: 200, body: undefined }]);

    await expect(createExportApi(getJson).listRecipes()).rejects.toThrow(
      "The list of the stage failed: HTTP 200: the answer holds no list",
    );
  });

  it("stops a list that does not end", async () => {
    const { getJson, paths } = getJsonWith([page(["Focaccia"], "again")]);

    await expect(createExportApi(getJson).listRecipes()).rejects.toThrow(
      `The list of the stage has more than ${LIST_MAX_PAGES} pages`,
    );
    expect(paths).toHaveLength(LIST_MAX_PAGES);
  });
});

describe("parseExportArguments", () => {
  it("names no file when the command line has no argument", () => {
    expect(parseExportArguments([])).toEqual({ ok: true });
  });

  it("gives the file of --out", () => {
    expect(parseExportArguments(["--out=scripts/data/catalog.json"])).toEqual({
      ok: true,
      out: "scripts/data/catalog.json",
    });
  });

  it("refuses --out with no file", () => {
    expect(parseExportArguments(["--out="])).toEqual({ ok: false, error: "--out needs a file" });
  });

  it("refuses an argument that it does not know", () => {
    expect(parseExportArguments(["--stage=prod"])).toEqual({
      ok: false,
      error: "Unknown argument --stage=prod",
    });
  });
});
