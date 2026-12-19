import { describe, expect, it } from "vitest";
import { isRecord } from "../../functions/shared/types";
import { CHANGE_KINDS, CHECK_PROBLEM_KINDS, decide, DEFECT_KINDS, TARGET_CUISINES } from "../../scripts/curation";
import type { Assessment, CatalogRecipe, RevisedRecipe } from "../../scripts/curation";
import {
  ASSESSMENT_SYSTEM,
  ASSESSMENT_TOOL,
  assessmentRequest,
  CHECK_SYSTEM,
  CHECK_TOOL,
  checkRequest,
  repairRequest,
  REVISION_SYSTEM,
  REVISION_TOOL,
  revisionRequest,
} from "../../scripts/curation-prompts";

const RECIPE: CatalogRecipe = {
  recipeId: "01a286c9-9676-72e7-81a5-867203ecbecf",
  name: "Spaghetti Carbonara",
  cuisine: "italian",
  description: "Pasta with egg, cheese, and cured pork.",
  prepTimeMinutes: 10,
  cookTimeMinutes: 15,
  servings: 2,
  ingredients: [
    { amount: "200", unit: "g", name: "spaghetti" },
    { amount: "100", unit: "g", name: "guanciale" },
  ],
  steps: ["Boil the pasta until al dente.", "Fry the guanciale, then toss everything with the eggs off the heat."],
  dietary: ["nut-free"],
};

const ASSESSMENT: Assessment = {
  isRecipe: true,
  defects: [{ kind: "missing_ingredient", severity: "major", detail: "Step 2 uses eggs; the list has none." }],
  excluded: [{ ingredient: "guanciale", category: "pork", role: "swappable", substitute: "bacon" }],
  repairable: true,
  cuisine: "italian",
  summary: "A short carbonara with no eggs in the list.",
};

const REVISED: RevisedRecipe = {
  name: RECIPE.name,
  description: RECIPE.description,
  prepTimeMinutes: 10,
  cookTimeMinutes: 15,
  servings: 2,
  ingredients: [
    { amount: "200", unit: "g", name: "spaghetti" },
    { amount: "100", unit: "g", name: "bacon" },
    { amount: "2", unit: "pieces", name: "eggs" },
  ],
  steps: ["Boil the pasta until al dente.", "Fry the bacon.", "Toss the pasta with the bacon and eggs off the heat."],
};

describe("the system prompts", () => {
  it("defines every defect kind and names every target cuisine for the assessment", () => {
    for (const kind of DEFECT_KINDS) expect(ASSESSMENT_SYSTEM).toContain(kind);
    for (const cuisine of TARGET_CUISINES) expect(ASSESSMENT_SYSTEM).toContain(cuisine);
  });

  it("defines every change kind for the revision and every problem kind for the check", () => {
    for (const kind of CHANGE_KINDS) expect(REVISION_SYSTEM).toContain(kind);
    for (const kind of CHECK_PROBLEM_KINDS) expect(CHECK_SYSTEM).toContain(kind);
  });

  it("tells the model in each prompt to quote the recipe in single quotes", () => {
    // A double-quoted quotation inside a list item makes the model send the whole list as one broken string.
    for (const prompt of [ASSESSMENT_SYSTEM, REVISION_SYSTEM, CHECK_SYSTEM]) expect(prompt).toContain("single quotes");
  });

  it("asks the editor for typographic quotation marks in the recipe, so that no straight double quote is needed", () => {
    expect(REVISION_SYSTEM).toContain("“pommade”");
  });

  it("tells the check which additions are in order, and to list only what the owner must look at", () => {
    expect(CHECK_SYSTEM).toContain("added_detail");
    expect(CHECK_SYSTEM).toContain("changed_method");
    expect(CHECK_SYSTEM).toContain("only when the owner must look");
  });

  it("states the owner's three exclusion rules in each prompt that judges ingredients", () => {
    for (const prompt of [ASSESSMENT_SYSTEM, REVISION_SYSTEM, CHECK_SYSTEM]) {
      expect(prompt).toContain("bacon");
      expect(prompt).toContain("tilapia");
      expect(prompt).toContain("oxtail");
    }
  });
});

describe("the tools", () => {
  it("have different names and schemas that are plain JSON", () => {
    const tools = [ASSESSMENT_TOOL, REVISION_TOOL, CHECK_TOOL];
    expect(new Set(tools.map((tool) => tool.name)).size).toBe(tools.length);
    for (const tool of tools) expect(JSON.parse(JSON.stringify(tool.inputSchema))).toEqual(tool.inputSchema);
  });
});

describe("the tool schemas under schema enforcement", () => {
  // Enforcement refuses a schema with an object that allows unnamed properties.
  const objectsOf = (schema: unknown): Record<string, unknown>[] => {
    if (Array.isArray(schema)) return schema.flatMap(objectsOf);
    if (!isRecord(schema)) return [];
    return [...(schema.type === "object" ? [schema] : []), ...Object.values(schema).flatMap(objectsOf)];
  };

  it("close every object and require every property", () => {
    for (const tool of [ASSESSMENT_TOOL, REVISION_TOOL, CHECK_TOOL]) {
      const objects = objectsOf(tool.inputSchema);
      expect(objects.length).toBeGreaterThan(1);
      for (const object of objects) {
        expect(object.additionalProperties).toBe(false);
        expect(object.required).toEqual(Object.keys(isRecord(object.properties) ? object.properties : {}));
      }
    }
  });
});

describe("the order of the tool fields", () => {
  it("gives the check a place to work before the list that the owner reads", () => {
    // A model reasons in the first text field that it gets. Without notes it reasons in the list of problems.
    const schema = CHECK_TOOL.inputSchema;
    const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
    expect(Object.keys(properties)).toEqual(["notes", "problems", "sameDish", "verdict"]);
  });
});

describe("assessmentRequest", () => {
  it("gives the recipe as it is shown, without its id and its dietary tags", () => {
    const text = assessmentRequest(RECIPE);
    expect(text).toContain("Spaghetti Carbonara");
    expect(text).toContain("Fry the guanciale, then toss everything with the eggs off the heat.");
    expect(text).toContain('"cuisine": "italian"');
    expect(text).not.toContain(RECIPE.recipeId);
    expect(text).not.toContain("nut-free");
  });

  it("gives the counts of a script, so that the model does not count lines", () => {
    expect(assessmentRequest(RECIPE)).toContain("2 ingredient lines, 0 of them with no amount, and 2 steps");
    const noAmounts = { ...RECIPE, ingredients: RECIPE.ingredients.map((line) => ({ ...line, amount: "as", unit: "needed" })) };
    expect(assessmentRequest(noAmounts)).toContain("2 ingredient lines, 2 of them with no amount, and 2 steps");
  });
});

describe("revisionRequest", () => {
  it("lists the repairs and the substitutions of the decision", () => {
    const text = revisionRequest(RECIPE, decide(RECIPE, ASSESSMENT));
    expect(text).toContain("major missing_ingredient: Step 2 uses eggs; the list has none.");
    expect(text).toContain("replace guanciale with bacon");
    expect(text).toContain('"name": "guanciale"');
    expect(text).not.toContain('"cuisine"');
  });
});

describe("checkRequest", () => {
  it("gives the original, the revision, and the changes that the editor declared", () => {
    const text = checkRequest(RECIPE, {
      recipe: REVISED,
      changes: [{ kind: "substitution", detail: "guanciale to bacon" }],
      unresolved: ["No amount for the cheese."],
    });
    expect(text).toContain('"name": "guanciale"');
    expect(text).toContain("Toss the pasta with the bacon and eggs off the heat.");
    expect(text).toContain("substitution: guanciale to bacon");
    expect(text).toContain("No amount for the cheese.");
  });
});

describe("repairRequest", () => {
  const first = {
    recipe: REVISED,
    changes: [{ kind: "substitution" as const, detail: "guanciale to bacon" }],
    unresolved: ["No amount for the cheese."],
  };
  const text = repairRequest(RECIPE, decide(RECIPE, ASSESSMENT), first, [
    "undeclared_change: Step 2 adds 'over medium heat'.",
    "a person who read the edit: The can line reads as '4 oz cans'.",
  ]);

  it("gives the original, the repair list, the first edit with its declared changes, and the problems", () => {
    expect(text).toContain('"name": "guanciale"');
    expect(text).toContain("replace guanciale with bacon");
    expect(text).toContain("Toss the pasta with the bacon and eggs off the heat.");
    expect(text).toContain("substitution: guanciale to bacon");
    expect(text).toContain("No amount for the cheese.");
    expect(text).toContain("- undeclared_change: Step 2 adds 'over medium heat'.");
    expect(text).toContain("- a person who read the edit: The can line reads as '4 oz cans'.");
    expect(text).not.toContain('"cuisine"');
  });

  it("keeps each part in its own section, the original first", () => {
    const order = ["<recipe>", "<repair_list>", "<first_edit>", "<declared_changes>", "<unresolved>", "<problems>"].map((tag) => text.indexOf(tag));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
  });

  it("asks for an edit of the original that keeps the parts with no problem and declares its changes against the original", () => {
    expect(text).toMatch(/Keep every part of the first edit that has no problem/);
    expect(text).toMatch(/between the original and the new edit/);
    expect(text).toMatch(/go back to the author's text/);
  });
});
