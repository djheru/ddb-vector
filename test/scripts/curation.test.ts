import { describe, expect, it } from "vitest";
import { validateRecipeInput } from "../../functions/shared/types";
import {
  contentOf,
  decide,
  diffRecipes,
  evaluationOf,
  findExcludedTerms,
  hashOf,
  mechanicalFacts,
  parseAssessment,
  parseCatalogRecipe,
  parseCheckReport,
  parseRevision,
  parseTextByRecipe,
  changedLinesOf,
  prefersSecondEdit,
  repairFindingsOf,
  reviewGroupOf,
  reviewReasonsOf,
  TARGET_CUISINES,
  targetCuisineOf,
  tierOf,
  toRecipeInput,
  withProblemByHand,
  withRemovalByHand,
} from "../../scripts/curation";
import type { Assessment, CatalogRecipe, CheckReport, DeclaredChange, Evaluation, RevisedRecipe } from "../../scripts/curation";

const recipe = (overrides: Partial<CatalogRecipe> = {}): CatalogRecipe => ({
  recipeId: "01a286c9-9676-72e7-81a5-867203ecbecf",
  name: "Test Stew",
  cuisine: "german",
  description: "A plain beef stew with onions and carrots.",
  prepTimeMinutes: 15,
  cookTimeMinutes: 120,
  servings: 4,
  ingredients: [
    { amount: "500", unit: "g", name: "beef chuck" },
    { amount: "2", unit: "pieces", name: "onions" },
    { amount: "as", unit: "needed", name: "salt" },
  ],
  steps: ["Brown the beef in a heavy pot.", "Add the onions and water, then simmer for 2 hours."],
  ...overrides,
});

const assessment = (overrides: Partial<Assessment> = {}): Assessment => ({
  isRecipe: true,
  defects: [],
  excluded: [],
  repairable: true,
  cuisine: "northern european",
  summary: "A clear stew.",
  ...overrides,
});

const termsOf = (overrides: Partial<CatalogRecipe>) =>
  findExcludedTerms(recipe(overrides)).map((found) => `${found.category}:${found.term}${found.trace ? ":trace" : ""}`);

describe("targetCuisineOf", () => {
  it("maps a national cuisine to its group", () => {
    expect(targetCuisineOf("austrian")).toBe("northern european");
    expect(targetCuisineOf("Portuguese")).toBe("iberian");
    expect(targetCuisineOf("thai")).toBe("southeast asian");
    expect(targetCuisineOf("italian")).toBe("italian");
  });

  it("gives no group for a cuisine that names no place", () => {
    expect(targetCuisineOf("international")).toBeUndefined();
    expect(targetCuisineOf("asian")).toBeUndefined();
    expect(targetCuisineOf("mediterranean")).toBeUndefined();
  });

  it("holds only names that the API accepts as a cuisine", () => {
    for (const cuisine of TARGET_CUISINES) {
      const result = validateRecipeInput({ ...toRecipeInput(recipe(), recipe(), cuisine) });
      expect(result.ok, cuisine).toBe(true);
    }
  });
});

describe("findExcludedTerms", () => {
  it("finds pork and lets bacon pass", () => {
    expect(termsOf({ ingredients: [{ amount: "150", unit: "g", name: "guanciale" }] })).toEqual(["pork:guanciale"]);
    expect(termsOf({ ingredients: [{ amount: "150", unit: "g", name: "bacon lardons" }] })).toEqual([]);
    expect(termsOf({ name: "Hamburger Buns" })).toEqual([]);
  });

  it("finds seafood outside the allowed list", () => {
    expect(termsOf({ name: "Cod Chowder" })).toEqual(["seafood:cod"]);
    expect(termsOf({ ingredients: [{ amount: "200", unit: "g", name: "shrimp" }, { amount: "1", unit: "pieces", name: "salmon fillet" }] })).toEqual([]);
  });

  it("reads a general word beside an allowed kind as that kind", () => {
    const line = (name: string) => ({ amount: "4", unit: "pieces", name });
    expect(termsOf({ ingredients: [line("chopped lobster tail or minced crab (optional) (seafood filling)")] })).toEqual([]);
    expect(termsOf({ ingredients: [line("tilapia fish fillets")] })).toEqual([]);
    expect(termsOf({ name: "Beer Battered Fish and Chips", ingredients: [line("tilapia fillets")] })).toEqual([]);
    expect(termsOf({ name: "Salmon Fish Cakes" })).toEqual([]);
  });

  it("keeps a general word that stands alone, and a named kind beside an allowed one", () => {
    const line = (name: string) => ({ amount: "4", unit: "pieces", name });
    expect(termsOf({ name: "Beer Battered Fish and Chips", ingredients: [line("potatoes")] })).toEqual(["seafood:fish"]);
    expect(termsOf({ ingredients: [line("fish fillets"), line("shrimp")] })).toEqual(["seafood:fish"]);
    expect(termsOf({ ingredients: [line("mixed seafood (shrimp, squid, mussels)")] })).toEqual(["seafood:squid", "seafood:mussels"]);
    expect(termsOf({ name: "Seafood Stew", ingredients: [line("cod fillets"), line("shrimp")] })).toEqual(["seafood:cod"]);
  });

  it("marks a stock made from an excluded thing as a trace, like a sauce", () => {
    const line = (name: string) => ({ amount: "1", unit: "l", name });
    expect(termsOf({ ingredients: [line("Fish stock (see 2.)")] })).toEqual(["seafood:fish stock:trace"]);
    expect(termsOf({ ingredients: [line("seafood broth")] })).toEqual(["seafood:fish stock:trace"]);
    expect(termsOf({ ingredients: [line("clam juice")] })).toEqual(["seafood:clam juice:trace"]);
    expect(termsOf({ ingredients: [line("pork stock")] })).toEqual(["pork:pork stock:trace"]);
    expect(termsOf({ ingredients: [line("chicken stock")] })).toEqual([]);
  });

  it("reads a line that names two sauces with one word \"sauce\" as two sauces", () => {
    const line = (name: string) => ({ amount: "1", unit: "tbsp", name });
    expect(termsOf({ name: "Pho Soup", ingredients: [line("Fish/Oyster Sauce")] })).toEqual([
      "seafood:fish sauce:trace",
      "seafood:oyster sauce:trace",
    ]);
    expect(termsOf({ ingredients: [line("fish or oyster sauce")] })).toEqual(["seafood:fish sauce:trace", "seafood:oyster sauce:trace"]);
    // A fish beside a sauce is still a fish.
    expect(termsOf({ ingredients: [line("fish, oyster sauce")] })).toEqual(["seafood:oyster sauce:trace", "seafood:fish"]);
  });

  it("marks a sauce made from an excluded thing as a trace", () => {
    expect(termsOf({ ingredients: [{ amount: "2", unit: "tbsp", name: "fish sauce" }] })).toEqual(["seafood:fish sauce:trace"]);
    expect(termsOf({ ingredients: [{ amount: "1", unit: "tsp", name: "Worcestershire sauce" }] })).toEqual([
      "seafood:worcestershire:trace",
    ]);
  });

  it("reads the usual wrong spellings of Worcestershire", () => {
    for (const name of ["Worchestershire sauce or something similar", "worcester sauce", "Worcestshire sauce"]) {
      expect(termsOf({ ingredients: [{ amount: "1", unit: "tsp", name }] })).toEqual(["seafood:worcestershire:trace"]);
    }
  });

  it("knows more names of sausages, and lets hemp hearts pass", () => {
    const line = (name: string) => ({ amount: "1", unit: "pieces", name });
    expect(termsOf({ ingredients: [line("Swedish falukorv")] })).toEqual(["pork:falukorv"]);
    expect(termsOf({ ingredients: [line("linguiça (type of Portuguese sausage)")] })).toEqual(["pork:linguiça", "pork:sausage"]);
    expect(termsOf({ ingredients: [line("rookworst")] })).toEqual(["pork:rookworst"]);
    expect(termsOf({ ingredients: [line("hemp hearts")] })).toEqual([]);
  });

  it("finds organ meats and lets beef tongue, oxtail, and look-alike words pass", () => {
    expect(termsOf({ name: "Liver and Onions" })).toEqual(["offal:liver"]);
    expect(termsOf({ ingredients: [{ amount: "1", unit: "kg", name: "oxtail" }, { amount: "1", unit: "pieces", name: "beef tongue" }] })).toEqual([]);
    expect(
      termsOf({
        name: "Hearty Bean Soup",
        ingredients: [
          { amount: "1", unit: "can", name: "kidney beans" },
          { amount: "20", unit: "g", name: "wood ear mushrooms" },
          { amount: "1", unit: "can", name: "artichoke hearts" },
        ],
      }),
    ).toEqual([]);
  });
});

describe("mechanicalFacts", () => {
  it("counts the steps, the method text, and the lines with no amount", () => {
    expect(mechanicalFacts(recipe())).toEqual({ stepCount: 2, methodChars: 80, ingredientCount: 3, noAmountCount: 1 });
  });
});

describe("parseAssessment", () => {
  it("reads a complete answer", () => {
    const parsed = parseAssessment({
      isRecipe: true,
      defects: [{ kind: "missing_quantity", severity: "major", detail: "No amount for the beef." }],
      excluded: [{ ingredient: "lard", category: "pork", role: "swappable", substitute: "butter" }],
      repairable: true,
      cuisine: "french",
      summary: "Workable.",
    });
    expect(parsed?.defects[0]?.kind).toBe("missing_quantity");
    expect(parsed?.excluded[0]?.substitute).toBe("butter");
  });

  it("refuses an answer with an unknown value", () => {
    expect(parseAssessment({ ...assessment(), cuisine: "martian" })).toBeUndefined();
    expect(parseAssessment({ ...assessment(), defects: [{ kind: "ugly", severity: "major", detail: "x" }] })).toBeUndefined();
    expect(parseAssessment("text")).toBeUndefined();
  });
});

describe("decide", () => {
  it("keeps a recipe with no defect and reports the new cuisine", () => {
    const decision = decide(recipe(), assessment());
    expect(decision.verdict).toBe("keep");
    expect(decision.cuisine).toBe("northern european");
    expect(decision.cuisineChanged).toBe(true);
  });

  it("uses the fixed group of a national cuisine, not the answer of the model", () => {
    expect(decide(recipe({ cuisine: "thai" }), assessment({ cuisine: "chinese" })).cuisine).toBe("southeast asian");
    expect(decide(recipe({ cuisine: "international" }), assessment({ cuisine: "french" })).cuisine).toBe("french");
  });

  it("removes text that is not a recipe", () => {
    expect(decide(recipe(), assessment({ isRecipe: false })).verdict).toBe("remove");
  });

  it("removes a recipe whose excluded ingredient is the dish", () => {
    const decision = decide(
      recipe(),
      assessment({ excluded: [{ ingredient: "octopus", category: "seafood", role: "core", substitute: "" }] }),
    );
    expect(decision.verdict).toBe("remove");
    expect(decision.reasons.join(" ")).toContain("octopus");
  });

  it("removes a recipe with a blocking defect that an editor cannot repair", () => {
    const blocking = { kind: "missing_step", severity: "blocking", detail: "No method." } as const;
    expect(decide(recipe(), assessment({ defects: [blocking], repairable: false })).verdict).toBe("remove");
    expect(decide(recipe(), assessment({ defects: [blocking], repairable: true })).verdict).toBe("improve");
  });

  it("improves a recipe with a swappable excluded ingredient and keeps a trace for the owner", () => {
    const decision = decide(
      recipe(),
      assessment({
        excluded: [
          { ingredient: "pancetta", category: "pork", role: "swappable", substitute: "bacon" },
          { ingredient: "fish sauce", category: "seafood", role: "trace", substitute: "" },
        ],
      }),
    );
    expect(decision.verdict).toBe("improve");
    expect(decision.substitutions.map((found) => found.ingredient)).toEqual(["pancetta"]);
    expect(decision.traces.map((found) => found.ingredient)).toEqual(["fish sauce"]);
  });

  it("dismisses a finding of the model about an ingredient that the owner allows", () => {
    const shrimpDish = recipe({ name: "Garlic Shrimp", ingredients: [{ amount: "400", unit: "g", name: "shrimp" }] });
    const wrong = assessment({
      excluded: [
        { ingredient: "shrimp", category: "seafood", role: "core", substitute: "" },
        { ingredient: "Chopped lobster tail, or minced crab (optional)", category: "seafood", role: "swappable", substitute: "shrimp" },
        { ingredient: "bacon lardons", category: "pork", role: "swappable", substitute: "beef" },
      ],
    });
    const decision = decide(shrimpDish, wrong);
    expect(decision.verdict).toBe("keep");
    expect(decision.substitutions).toEqual([]);
    expect(decision.dismissed.map((found) => found.ingredient)).toEqual([
      "shrimp",
      "Chopped lobster tail, or minced crab (optional)",
      "bacon lardons",
    ]);
  });

  it("keeps a finding that names an allowed and an excluded ingredient, or an ingredient that the word scan does not know", () => {
    const findings = [
      { ingredient: "bacon and pork sausage", category: "pork", role: "swappable", substitute: "bacon and beef sausage" },
      { ingredient: "shrimp, squid, and mussels", category: "seafood", role: "swappable", substitute: "shrimp" },
      { ingredient: "bottarga", category: "seafood", role: "trace", substitute: "" },
    ] as const;
    const decision = decide(recipe(), assessment({ excluded: [...findings] }));
    expect(decision.dismissed).toEqual([]);
    expect(decision.substitutions).toHaveLength(2);
    expect(decision.traces).toHaveLength(1);
  });

  it("replaces a plain white fish and never removes the recipe for it, whatever role the model gives", () => {
    const fishAndChips = recipe({ name: "Beer Battered Fish and Chips", ingredients: [{ amount: "4", unit: "pieces", name: "cod fillets" }] });
    const decision = decide(
      fishAndChips,
      assessment({ excluded: [{ ingredient: "cod fillets", category: "seafood", role: "core", substitute: "" }] }),
    );
    expect(decision.verdict).toBe("improve");
    expect(decision.substitutions).toEqual([
      { ingredient: "cod fillets", category: "seafood", role: "swappable", substitute: "tilapia" },
    ]);
    expect(decision.reasons).toEqual(["replace cod fillets with tilapia"]);
  });

  it("removes a recipe that is named after an excluded ingredient, whatever role the model gives", () => {
    const swappable = (ingredient: string) => ({ ingredient, category: "pork", role: "swappable", substitute: "beef or chicken sausage" }) as const;
    const soup = recipe({ name: "Chorizo & Chickpea Soup", ingredients: [{ amount: "200", unit: "g", name: "Chorizo Sausage(s)" }] });
    const decision = decide(soup, assessment({ excluded: [swappable("Chorizo Sausage(s)")] }));
    expect(decision.verdict).toBe("remove");
    expect(decision.reasons).toEqual(["named after an excluded ingredient: chorizo"]);

    const stroganoff = recipe({ name: "Korv Stroganoff", ingredients: [{ amount: "400", unit: "g", name: "Swedish falukorv" }] });
    expect(decide(stroganoff, assessment({ excluded: [swappable("Swedish falukorv")] })).verdict).toBe("remove");
  });

  it("does not remove for a name that an allowed kind makes true, or for a plain white fish in the name", () => {
    const paella = recipe({ name: "Seafood Paella", ingredients: [{ amount: "300", unit: "g", name: "shrimp" }] });
    expect(decide(paella, assessment()).verdict).toBe("keep");

    const chowder = recipe({ name: "Cod Chowder", ingredients: [{ amount: "400", unit: "g", name: "cod fillets" }] });
    const decision = decide(chowder, assessment({ excluded: [{ ingredient: "cod fillets", category: "seafood", role: "core", substitute: "" }] }));
    expect(decision.verdict).toBe("improve");
    expect(decision.reasons).toEqual(["replace cod fillets with tilapia"]);

    const wrap = recipe({ name: "Breakfast Wrap", ingredients: [{ amount: "2", unit: "pieces", name: "sausages" }] });
    const side = { ingredient: "sausages", category: "pork", role: "swappable", substitute: "beef or chicken sausages" } as const;
    expect(decide(wrap, assessment({ excluded: [side] })).verdict).toBe("improve");
  });

  it("replaces a plain white fish that the word scan finds and the model did not report", () => {
    const aljotta = recipe({
      name: "Aljotta",
      ingredients: [
        { amount: "1", unit: "l", name: "Fish stock" },
        { amount: "500", unit: "g", name: "Fish, raw" },
        { amount: "2", unit: "tbsp", name: "frying oil/lard" },
      ],
    });
    const lard = { ingredient: "frying oil/lard", category: "pork", role: "swappable", substitute: "vegetable oil" } as const;
    const decision = decide(aljotta, assessment({ excluded: [lard] }));
    expect(decision.verdict).toBe("improve");
    expect(decision.substitutions).toEqual([lard, { ingredient: "Fish, raw", category: "seafood", role: "swappable", substitute: "tilapia" }]);
    expect(decision.reasons).toEqual(["replace frying oil/lard with vegetable oil", "replace Fish, raw with tilapia"]);
    // The stock stays on the list for the owner. The fish is settled, so it is not "scan only" any more.
    expect(decision.scanOnly).toEqual([{ category: "seafood", term: "fish stock", trace: true }]);
  });

  it("keeps on the scan list what the rule for white fish cannot settle", () => {
    const stew = recipe({
      name: "Fish Stew",
      ingredients: [{ amount: "300", unit: "g", name: "squid rings" }, { amount: "300", unit: "g", name: "smoked haddock" }],
    });
    const decision = decide(stew, assessment());
    expect(decision.substitutions).toEqual([]);
    expect(decision.scanOnly.map((found) => found.term)).toEqual(["fish", "squid", "haddock"]);
  });

  it("leaves the role of the model for a cured fish, for a fish beside other seafood, and for other seafood", () => {
    for (const ingredient of ["smoked haddock", "salt cod", "cod and mussels", "octopus"]) {
      const decision = decide(
        recipe(),
        assessment({ excluded: [{ ingredient, category: "seafood", role: "core", substitute: "" }] }),
      );
      expect(decision.verdict).toBe("remove");
    }
  });

  it("sends a recipe to the editor when half of its ingredient lines have no amount and the model reports no defect", () => {
    const noAmount = { amount: "as", unit: "needed" };
    const mostlyBare = recipe({
      ingredients: [
        { ...noAmount, name: "chicken breast" },
        { ...noAmount, name: "apples" },
        { ...noAmount, name: "onions" },
        { amount: "1", unit: "glass", name: "wine" },
      ],
    });
    const decision = decide(mostlyBare, assessment());
    expect(decision.verdict).toBe("improve");
    expect(decision.reasons).toEqual(["3 of 4 ingredient lines have no amount: chicken breast; apples; onions"]);

    const seasoned = recipe({ ingredients: [...recipe().ingredients, { ...noAmount, name: "pepper" }] });
    expect(decide(seasoned, assessment()).verdict).toBe("keep");
  });

  it("does not repeat the count of lines with no amount when the model reports the missing amounts", () => {
    const noAmount = { amount: "as", unit: "needed" };
    const bare = recipe({ ingredients: [{ ...noAmount, name: "rice" }, { ...noAmount, name: "chicken" }] });
    const reported = assessment({ defects: [{ kind: "missing_quantity", severity: "major", detail: "Rice and chicken have no amount." }] });
    expect(decide(bare, reported).reasons).toEqual(["major missing_quantity: Rice and chicken have no amount."]);
  });

  it("reports an excluded word that the model did not report", () => {
    const decision = decide(recipe({ ingredients: [{ amount: "200", unit: "g", name: "chorizo" }] }), assessment());
    expect(decision.scanOnly.map((found) => found.term)).toEqual(["chorizo"]);
  });

  it("reports a sauce of the word scan when the model reports no sauce of that group", () => {
    const fishAndSauce = recipe({
      ingredients: [
        { amount: "4", unit: "pieces", name: "cod fillets" },
        { amount: "2", unit: "tbsp", name: "fish sauce" },
      ],
    });
    const codOnly = assessment({
      excluded: [{ ingredient: "cod fillets", category: "seafood", role: "swappable", substitute: "tilapia" }],
    });
    expect(decide(fishAndSauce, codOnly).scanOnly).toEqual([{ category: "seafood", term: "fish sauce", trace: true }]);

    const both = assessment({
      excluded: [...codOnly.excluded, { ingredient: "fish sauce", category: "seafood", role: "trace", substitute: "" }],
    });
    expect(decide(fishAndSauce, both).scanOnly).toEqual([]);
  });
});

describe("withRemovalByHand", () => {
  it("leaves the decision as it is when no person removed the recipe", () => {
    const decision = decide(recipe(), assessment());
    expect(withRemovalByHand(decision, undefined)).toBe(decision);
  });

  it("removes a recipe that the rules keep, and gives the reason of the person", () => {
    const decision = withRemovalByHand(decide(recipe(), assessment()), "near-duplicate of Classic Apple Pie");
    expect(decision.verdict).toBe("remove");
    expect(decision.reasons).toEqual(["near-duplicate of Classic Apple Pie"]);
  });

  it("adds the reason to a recipe that the rules remove already", () => {
    const pork = recipe({ name: "Pork Dumplings", ingredients: [{ amount: "300", unit: "g", name: "ground pork" }] });
    const decision = withRemovalByHand(decide(pork, assessment()), "near-duplicate of Chicken Dumplings");
    expect(decision.verdict).toBe("remove");
    expect(decision.reasons).toEqual(["named after an excluded ingredient: pork", "near-duplicate of Chicken Dumplings"]);
  });
});

describe("parseTextByRecipe", () => {
  it("reads an object of recipe id and text", () => {
    expect(parseTextByRecipe({ a1: "near-duplicate of X" })).toEqual(new Map([["a1", "near-duplicate of X"]]));
  });

  it("rejects a list, an empty text, and a value that is not text", () => {
    expect(parseTextByRecipe(["a1"])).toBeUndefined();
    expect(parseTextByRecipe({ a1: " " })).toBeUndefined();
    expect(parseTextByRecipe({ a1: 3 })).toBeUndefined();
  });
});

describe("parseRevision and toRecipeInput", () => {
  const revised: RevisedRecipe = {
    name: "Test Stew",
    description: "A plain beef stew with onions.",
    prepTimeMinutes: 15,
    cookTimeMinutes: 120,
    servings: 4,
    ingredients: [{ amount: "500", unit: "g", name: "beef chuck" }],
    steps: ["Brown the beef in a heavy pot over medium-high heat."],
  };

  it("reads a revision", () => {
    const parsed = parseRevision({ recipe: revised, changes: [{ kind: "wording", detail: "Step 1 names the heat." }], unresolved: [] });
    expect(parsed?.recipe.steps).toHaveLength(1);
    expect(parseRevision({ recipe: { ...revised, servings: "4" }, changes: [], unresolved: [] })).toBeUndefined();
  });

  it("builds an API input that carries the dietary tags of the original", () => {
    const input = toRecipeInput(recipe({ dietary: ["gluten-free"] }), revised, "northern european");
    expect(input.dietary).toEqual(["gluten-free"]);
    expect(input.cuisine).toBe("northern european");
    expect(validateRecipeInput(input).ok).toBe(true);
    expect(toRecipeInput(recipe({ dietary: [] }), revised, "french")).not.toHaveProperty("dietary");
  });
});

describe("diffRecipes and tierOf", () => {
  const accept: CheckReport = { sameDish: true, problems: [], verdict: "accept" };

  it("sees no content change when only the wording of the steps changes", () => {
    const after = { ...recipe(), steps: ["Brown the beef in a heavy pot over high heat.", "Add the onions and water. Simmer for 2 hours."] };
    const diff = diffRecipes(recipe(), after);
    expect(diff.stepsChanged).toBe(true);
    expect(diff.contentChanges).toEqual([]);
    expect(tierOf(diff, accept, [], [])).toBe("auto");
  });

  it("sees a new ingredient, a changed amount, and a changed number", () => {
    const after = {
      ...recipe(),
      cookTimeMinutes: 150,
      ingredients: [
        { amount: "750", unit: "g", name: "beef chuck" },
        { amount: "2", unit: "pieces", name: "onions" },
        { amount: "as", unit: "needed", name: "salt" },
        { amount: "2", unit: "pieces", name: "carrots" },
      ],
    };
    const diff = diffRecipes(recipe(), after);
    expect(diff.contentChanges).toEqual([
      "cookTimeMinutes: 120 to 150",
      "new ingredient: 2 pieces carrots",
      "amount: 500 g beef chuck to 750 g beef chuck",
    ]);
    expect(tierOf(diff, accept, [], [])).toBe("review");
  });

  it("does not count a repaired split of the same ingredient line as a change", () => {
    const before = recipe({ ingredients: [{ amount: "Onions", unit: "2", name: "medium-sized, minced" }] });
    const after = { ...before, ingredients: [{ amount: "2", unit: "pieces", name: "onions, medium-sized, minced" }] };
    expect(diffRecipes(before, after).contentChanges).toEqual([]);
  });

  it("rejects a revision that the API refuses, that the checker rejects, or that keeps an excluded ingredient", () => {
    const diff = diffRecipes(recipe(), recipe());
    expect(tierOf(diff, accept, ["steps[0]: length must be 5-1000"], [])).toBe("rejected");
    expect(tierOf(diff, { ...accept, verdict: "reject" }, [], [])).toBe("rejected");
    expect(tierOf(diff, accept, [], [{ category: "pork", term: "ham", trace: false }])).toBe("review");
    expect(tierOf(diff, { ...accept, verdict: "review" }, [], [])).toBe("review");
  });
});

describe("parseCheckReport", () => {
  it("reads a report and refuses an unknown verdict", () => {
    expect(parseCheckReport({ sameDish: true, problems: [], verdict: "accept" })?.verdict).toBe("accept");
    expect(parseCheckReport({ sameDish: true, problems: [], verdict: "fine" })).toBeUndefined();
  });
});

describe("parseCatalogRecipe", () => {
  const stored = {
    ...recipe({ dietary: ["vegan"] }),
    ownerId: "f4d884b8-0000-0000-0000-000000000000",
    ownerName: "Someone",
    createdAt: "2026-12-18T01:00:00.000Z",
    ratingCount: 0,
  };

  it("keeps the fields that the pass reads and drops the others", () => {
    expect(parseCatalogRecipe(stored)).toEqual(recipe({ dietary: ["vegan"] }));
  });

  it("reads a recipe with no dietary list", () => {
    expect(parseCatalogRecipe(recipe())).toEqual(recipe());
  });

  it("returns undefined when a field is absent or has the wrong type", () => {
    expect(parseCatalogRecipe({ ...stored, recipeId: undefined })).toBeUndefined();
    expect(parseCatalogRecipe({ ...stored, servings: "4" })).toBeUndefined();
    expect(parseCatalogRecipe({ ...stored, steps: ["ok", 3] })).toBeUndefined();
    expect(parseCatalogRecipe({ ...stored, dietary: "vegan" })).toBeUndefined();
    expect(parseCatalogRecipe("a recipe")).toBeUndefined();
  });
});

describe("contentOf and hashOf", () => {
  it("gives the same hash for the same content under a different id", () => {
    expect(hashOf(contentOf(recipe({ recipeId: "another-id" })))).toBe(hashOf(contentOf(recipe())));
  });

  it("does not depend on the key order of an ingredient", () => {
    const reordered = recipe({
      ingredients: recipe().ingredients.map(({ amount, unit, name }) => ({ name, unit, amount })),
    });
    expect(hashOf(contentOf(reordered))).toBe(hashOf(contentOf(recipe())));
  });

  it("changes when a step, the cuisine, or a dietary tag changes", () => {
    const base = hashOf(contentOf(recipe()));
    expect(hashOf(contentOf(recipe({ steps: ["Brown the beef in a heavy pot.", "Simmer."] })))).not.toBe(base);
    expect(hashOf(contentOf(recipe({ cuisine: "french" })))).not.toBe(base);
    expect(hashOf(contentOf(recipe({ dietary: ["vegan"] })))).not.toBe(base);
  });

  it("reads a revision, which has no cuisine and no dietary list", () => {
    const { recipeId: _recipeId, cuisine: _cuisine, ...revised } = recipe();
    expect(hashOf(contentOf(revised))).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("diffRecipes on ingredient lines, and declared changes in tierOf", () => {
  const accept: CheckReport = { sameDish: true, problems: [], verdict: "accept" };
  const withIngredients = (ingredients: CatalogRecipe["ingredients"]): CatalogRecipe => recipe({ ingredients });
  const changesOf = (before: CatalogRecipe["ingredients"], after: CatalogRecipe["ingredients"]): readonly string[] =>
    diffRecipes(withIngredients(before), withIngredients(after)).contentChanges;

  it("sees a different ingredient on a line that keeps its preparation words", () => {
    expect(
      changesOf(
        [{ amount: "150", unit: "g", name: "guanciale, cubed" }],
        [{ amount: "150", unit: "g", name: "bacon, cubed" }],
      ),
    ).toEqual(["ingredient: 150 g guanciale, cubed to 150 g bacon, cubed"]);
  });

  it("sees no change in a plural, a preparation that the editor adds, or a note that the editor cuts", () => {
    expect(
      changesOf(
        [
          { amount: "2", unit: "pieces", name: "onions" },
          { amount: "1", unit: "clove", name: "garlic, roughly chopped (fresh is fine, but not dry)" },
          { amount: "3", unit: "pieces", name: "Tomatoes" },
        ],
        [
          { amount: "2", unit: "pieces", name: "onion, finely chopped" },
          { amount: "1", unit: "clove", name: "garlic, roughly chopped" },
          { amount: "3", unit: "pieces", name: "tomato (ripe)" },
        ],
      ),
    ).toEqual([]);
  });

  it("reads a fraction sign and its written form as the same amount", () => {
    expect(
      changesOf(
        [{ amount: "½", unit: "cup", name: "mayonnaise" }, { amount: "1¼", unit: "cups", name: "flour" }],
        [{ amount: "1/2", unit: "cup", name: "mayonnaise" }, { amount: "1 1/4", unit: "cups", name: "flour" }],
      ),
    ).toEqual([]);
  });

  it("sends a revision to review when the editor declares a change of substance that the comparison does not see", () => {
    const diff = diffRecipes(recipe(), recipe());
    const declare = (kind: DeclaredChange["kind"]): DeclaredChange[] => [{ kind, detail: "A detail." }];
    expect(tierOf(diff, accept, [], [], declare("wording"))).toBe("auto");
    expect(tierOf(diff, accept, [], [], declare("step_order_or_split"))).toBe("auto");
    expect(tierOf(diff, accept, [], [], declare("substitution"))).toBe("review");
    expect(tierOf(diff, accept, [], [], declare("estimated_quantity"))).toBe("review");
    expect(tierOf(diff, accept, [], [], declare("changed_time_or_servings"))).toBe("review");
  });

  it("lets a detail from standard practice pass, and sends a changed heat or time of the author to review", () => {
    const diff = diffRecipes(recipe(), recipe());
    expect(tierOf(diff, accept, [], [], [{ kind: "added_detail", detail: "The oil temperature for the cutlets." }])).toBe("auto");
    expect(tierOf(diff, accept, [], [], [{ kind: "changed_method", detail: "Maximum heat to medium heat." }])).toBe("review");
  });

  it("says why a person reads a revision, and gives no reason for an edit of wording", () => {
    const same = diffRecipes(recipe(), recipe());
    const review: CheckReport = { sameDish: true, problems: [{ kind: "invented_fact", detail: "The flour estimate is high." }], verdict: "review" };
    const declared: DeclaredChange[] = [
      { kind: "wording", detail: "Clearer steps." },
      { kind: "estimated_quantity", detail: "Beef: 1.5 lbs." },
      { kind: "estimated_quantity", detail: "Flour: 3 tbsp." },
      { kind: "substitution", detail: "Lard to butter." },
    ];
    expect(reviewReasonsOf(same, accept, [], [{ kind: "wording", detail: "Clearer steps." }, { kind: "added_detail", detail: "Oil temperature." }], [])).toEqual([]);
    expect(reviewReasonsOf(same, review, [{ category: "seafood", term: "cod", trace: false }], declared, ["Baking soda: 1/2 tsp or 1 tsp."])).toEqual([
      "substitutions: 1",
      "estimated amounts: 2",
      "check: 1 problem",
      "excluded words: cod",
      "open points: 1",
    ]);
  });

  it("names a change that the comparison found and the editor did not declare", () => {
    const changed = diffRecipes(recipe(), recipe({ servings: 12 }));
    expect(changed.contentChanges).toHaveLength(1);
    expect(reviewReasonsOf(changed, accept, [], [{ kind: "wording", detail: "Clearer steps." }], [])).toEqual(["undeclared changes: 1"]);
    expect(reviewReasonsOf(changed, accept, [], [{ kind: "changed_time_or_servings", detail: "Servings: 12." }], [])).toEqual([
      "changed times or servings: 1",
    ]);
  });

  it("says that the check asks for a reading when it lists no problem", () => {
    const same = diffRecipes(recipe(), recipe());
    const review: CheckReport = { sameDish: true, problems: [], verdict: "review" };
    expect(reviewReasonsOf(same, review, [], [], [])).toEqual(["check: asks for a reading"]);
  });

  it("does not count a sauce or seasoning as an excluded word that remains", () => {
    const same = diffRecipes(recipe(), recipe());
    expect(reviewReasonsOf(same, accept, [{ category: "seafood", term: "fish sauce", trace: true }], [], [])).toEqual([]);
  });

  it("sends a revision to review when the editor left a repair open for the owner", () => {
    const diff = diffRecipes(recipe(), recipe());
    expect(tierOf(diff, accept, [], [], [], [])).toBe("auto");
    expect(tierOf(diff, accept, [], [], [], ["The list says 1/2 tsp of baking soda and the boiling step says 1 tsp."])).toBe("review");
  });
});

describe("changedLinesOf", () => {
  it("gives the lines that left and the lines that came, in their order, and no line that stayed", () => {
    const before = ["as needed beef", "2 tbsp butter", "to taste salt"];
    const after = ["1.5 lbs beef", "2 tbsp butter", "to taste salt", "12 oz egg noodles"];
    expect(changedLinesOf(before, after)).toEqual({ removed: ["as needed beef"], added: ["1.5 lbs beef", "12 oz egg noodles"] });
    expect(changedLinesOf(before, before)).toEqual({ removed: [], added: [] });
  });
});

describe("reviewGroupOf", () => {
  const same = diffRecipes(recipe(), recipe());
  const accept: CheckReport = { sameDish: true, problems: [], verdict: "accept" };
  const review: CheckReport = { sameDish: true, problems: [{ kind: "new_defect", detail: "A wrong pair." }], verdict: "review" };
  const swap: DeclaredChange = { kind: "substitution", detail: "Cod to tilapia." };
  const estimate: DeclaredChange = { kind: "estimated_quantity", detail: "Beef: 1.5 lbs." };

  it("puts a problem of the check first, then a substitution, then an open point, then the rest", () => {
    expect(reviewGroupOf(same, review, [], [swap], ["An open point."])).toBe("check");
    expect(reviewGroupOf(same, accept, [], [swap, estimate], ["An open point."])).toBe("substitution");
    expect(reviewGroupOf(same, accept, [{ category: "seafood", term: "cod", trace: false }], [estimate], [])).toBe("substitution");
    expect(reviewGroupOf(same, accept, [], [estimate], ["An open point."])).toBe("open");
    expect(reviewGroupOf(same, accept, [], [estimate], [])).toBe("substance");
  });

  it("gives no group to a revision that changes wording only", () => {
    expect(reviewGroupOf(same, accept, [], [{ kind: "wording", detail: "Clearer steps." }], [])).toBeUndefined();
  });
});

describe("evaluationOf", () => {
  const same = diffRecipes(recipe(), recipe());
  const accept: CheckReport = { sameDish: true, problems: [], verdict: "accept" };
  const estimate: DeclaredChange = { kind: "estimated_quantity", detail: "Beef: 1.5 lbs." };

  it("gives the tier, the reasons, and the group of one checked revision", () => {
    expect(evaluationOf(same, accept, [], [], [estimate], [])).toEqual({
      tier: "review",
      reviewReasons: ["estimated amounts: 1"],
      reviewGroup: "substance",
    });
  });

  it("gives no group to a revision of wording", () => {
    expect(evaluationOf(same, accept, [], [], [{ kind: "wording", detail: "Clearer steps." }], [])).toEqual({
      tier: "auto",
      reviewReasons: [],
    });
  });
});

describe("withProblemByHand", () => {
  const same = diffRecipes(recipe(), recipe());
  const accept: CheckReport = { sameDish: true, problems: [], verdict: "accept" };
  const wording = evaluationOf(same, accept, [], [], [{ kind: "wording", detail: "Clearer steps." }], []);

  it("leaves the evaluation as it is when no person found a problem", () => {
    expect(withProblemByHand(wording, undefined)).toBe(wording);
  });

  it("sends a revision of wording to a person, with the problem as the reason", () => {
    expect(withProblemByHand(wording, "The last step claims that a sealed jar keeps on a shelf.")).toEqual({
      tier: "review",
      reviewReasons: ["a person found a problem: The last step claims that a sealed jar keeps on a shelf."],
      reviewGroup: "check",
    });
  });

  it("keeps a refused revision refused", () => {
    const refused = evaluationOf(same, { ...accept, verdict: "reject" }, [], []);
    expect(withProblemByHand(refused, "A wrong unit.").tier).toBe("rejected");
  });
});

describe("repairFindingsOf", () => {
  const accept: CheckReport = { sameDish: true, problems: [], verdict: "accept" };

  it("is empty for a revision that the check accepts, the site accepts, and no person refuses", () => {
    expect(repairFindingsOf(accept, [], undefined)).toEqual([]);
  });

  it("is empty when the check asks for a reading and names no problem", () => {
    expect(repairFindingsOf({ ...accept, verdict: "review" }, [], undefined)).toEqual([]);
  });

  it("lists the problems of the check, what the site refuses, and the problem that a person found", () => {
    const check: CheckReport = {
      sameDish: true,
      problems: [{ kind: "undeclared_change", detail: "Step 2 adds 'over medium heat'." }],
      verdict: "review",
    };
    expect(repairFindingsOf(check, ["steps[0]: length must be 5-1000"], "The can line reads as '4 oz cans'.")).toEqual([
      "undeclared_change: Step 2 adds 'over medium heat'.",
      "the site refuses the edit: steps[0]: length must be 5-1000",
      "a person who read the edit: The can line reads as '4 oz cans'.",
    ]);
  });

  it("names a different dish when the check gives no problem of that kind", () => {
    expect(repairFindingsOf({ sameDish: false, problems: [], verdict: "reject" }, [], undefined)).toEqual([
      "changed_dish: the edit is not the same dish as the original",
    ]);
    const named: CheckReport = { sameDish: false, problems: [{ kind: "changed_dish", detail: "It is Eggs Royale now." }], verdict: "reject" };
    expect(repairFindingsOf(named, [], undefined)).toEqual(["changed_dish: It is Eggs Royale now."]);
  });
});

describe("prefersSecondEdit", () => {
  const refused: Evaluation = { tier: "rejected", reviewReasons: [] };
  const problem: Evaluation = { tier: "review", reviewReasons: ["check: 1 problem"], reviewGroup: "check" };
  const accepted: Evaluation = { tier: "review", reviewReasons: ["estimated amounts: 1"], reviewGroup: "substance" };
  const wording: Evaluation = { tier: "auto", reviewReasons: [] };

  it("takes a second edit that stands better than the first", () => {
    expect(prefersSecondEdit(refused, problem)).toBe(true);
    expect(prefersSecondEdit(problem, accepted)).toBe(true);
    expect(prefersSecondEdit(problem, wording)).toBe(true);
  });

  it("takes a second edit that stands as well as the first: it answers the problems of the first", () => {
    expect(prefersSecondEdit(problem, problem)).toBe(true);
    expect(prefersSecondEdit(refused, refused)).toBe(true);
  });

  it("keeps the first edit when the second stands worse", () => {
    expect(prefersSecondEdit(problem, refused)).toBe(false);
    expect(prefersSecondEdit(accepted, problem)).toBe(false);
  });
});
