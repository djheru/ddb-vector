import { describe, expect, it } from "vitest";
import { recipeFixture } from "../test/utils";
import {
  dietaryTagSchema,
  emptyRecipeForm,
  formToRecipeInput,
  RECIPE_LIMITS,
  recipeFormSchema,
  recipeToForm,
} from "./recipeForm";
import type { RecipeFormValues } from "./recipeForm";

const valid = (overrides: Partial<RecipeFormValues> = {}): RecipeFormValues => ({
  name: "Chana Masala",
  cuisine: "Indian",
  description: "Chickpeas simmered in a spiced tomato and onion gravy.",
  prepTimeMinutes: 15,
  cookTimeMinutes: 35,
  servings: 4,
  dietary: ["vegan"],
  ingredients: [{ amount: "800", unit: "g", name: "chickpeas" }],
  steps: [{ text: "Simmer the chickpeas in the gravy." }],
  ...overrides,
});

const pathsOf = (values: unknown): string[] => {
  const result = recipeFormSchema.safeParse(values);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
};

describe("recipeFormSchema", () => {
  it("accepts a complete recipe", () => {
    expect(pathsOf(valid())).toEqual([]);
  });

  it("rejects the untouched new-recipe form at every required text field", () => {
    expect(pathsOf(emptyRecipeForm())).toEqual(
      expect.arrayContaining([
        "name",
        "cuisine",
        "description",
        "ingredients.0.amount",
        "ingredients.0.unit",
        "ingredients.0.name",
        "steps.0.text",
      ]),
    );
  });

  it("trims text before it checks the length", () => {
    expect(pathsOf(valid({ name: "  a  " }))).toEqual(["name"]);
    const parsed = recipeFormSchema.parse(valid({ name: "  Dal  " }));
    expect(parsed.name).toBe("Dal");
  });

  it.each(["Tex-Mex", "middle eastern", "Thai"])("accepts the cuisine %s", (cuisine) => {
    expect(pathsOf(valid({ cuisine }))).toEqual([]);
  });

  it.each(["Thai 2", "c0de", "<b>", "x"])("rejects the cuisine %s", (cuisine) => {
    expect(pathsOf(valid({ cuisine }))).toContain("cuisine");
  });

  it("names the field in each message", () => {
    const result = recipeFormSchema.safeParse(valid({ description: "short" }));
    expect(result.success).toBe(false);
    expect(result.success ? "" : result.error.issues[0]?.message).toBe(
      "Use at least 10 characters for the description.",
    );
  });

  it.each([
    ["prepTimeMinutes", -1],
    ["prepTimeMinutes", RECIPE_LIMITS.minutes.max + 1],
    ["cookTimeMinutes", 2.5],
    ["servings", 0],
    ["servings", RECIPE_LIMITS.servings.max + 1],
  ] as const)("rejects %s = %d", (field, value) => {
    expect(pathsOf(valid({ [field]: value }))).toEqual([field]);
  });

  it("rejects an emptied number field, which the browser reports as NaN", () => {
    expect(pathsOf(valid({ servings: Number.NaN }))).toEqual(["servings"]);
  });

  it("accepts zero minutes of cooking, for a salad", () => {
    expect(pathsOf(valid({ cookTimeMinutes: 0 }))).toEqual([]);
  });

  it("needs at least one ingredient and one step", () => {
    expect(pathsOf(valid({ ingredients: [] }))).toEqual(["ingredients"]);
    expect(pathsOf(valid({ steps: [] }))).toEqual(["steps"]);
  });

  it("limits the lists to the API maximums", () => {
    const ingredient = { amount: "1", unit: "g", name: "salt" };
    const tooManyIngredients = Array.from({ length: RECIPE_LIMITS.ingredients.max + 1 }, () => ingredient);
    const tooManySteps = Array.from({ length: RECIPE_LIMITS.steps.max + 1 }, () => ({ text: "Stir it well." }));
    const tooManyTags = Array.from({ length: RECIPE_LIMITS.dietaryItems.max + 1 }, () => "vegan");
    expect(pathsOf(valid({ ingredients: tooManyIngredients }))).toEqual(["ingredients"]);
    expect(pathsOf(valid({ steps: tooManySteps }))).toEqual(["steps"]);
    expect(pathsOf(valid({ dietary: tooManyTags }))).toEqual(["dietary"]);
  });

  it("points at the exact row that is wrong", () => {
    const ingredients = [
      { amount: "1", unit: "kg", name: "flour" },
      { amount: "", unit: "g", name: "y" },
    ];
    expect(pathsOf(valid({ ingredients }))).toEqual(["ingredients.1.amount", "ingredients.1.name"]);
  });
});

describe("dietaryTagSchema", () => {
  it("accepts a hyphenated tag", () => {
    expect(dietaryTagSchema.safeParse("nut-free").success).toBe(true);
  });

  it("rejects digits and symbols", () => {
    expect(dietaryTagSchema.safeParse("keto2").success).toBe(false);
    expect(dietaryTagSchema.safeParse("#vegan").success).toBe(false);
  });
});

describe("recipeToForm", () => {
  it("copies a stored recipe into form values", () => {
    const recipe = recipeFixture({ imageKey: "uploads/u/1.jpg", imageUrl: "https://cdn.test/1.jpg" });
    expect(recipeToForm(recipe)).toEqual({
      name: "Spaghetti Carbonara",
      cuisine: "italian",
      description: recipe.description,
      prepTimeMinutes: 10,
      cookTimeMinutes: 20,
      servings: 4,
      dietary: ["nut-free"],
      ingredients: recipe.ingredients,
      steps: [{ text: recipe.steps[0] }, { text: recipe.steps[1] }],
      imageKey: "uploads/u/1.jpg",
    });
  });

  it("does not carry server-only fields into the form", () => {
    const form = recipeToForm(recipeFixture({ ownerId: "u", ratingCount: 3, ratingAverage: 4 }));
    expect(form).not.toHaveProperty("ownerId");
    expect(form).not.toHaveProperty("ratingCount");
    expect(form).not.toHaveProperty("imageUrl");
    expect(form).not.toHaveProperty("imageKey");
  });

  it("fills the numbers that an older recipe does not have", () => {
    const { prepTimeMinutes: _prep, cookTimeMinutes: _cook, servings: _servings, ...bare } = recipeFixture();
    expect(recipeToForm(bare)).toMatchObject({ prepTimeMinutes: 0, cookTimeMinutes: 0, servings: 1 });
  });
});

describe("formToRecipeInput", () => {
  it("builds the request body", () => {
    expect(formToRecipeInput(valid({ imageKey: "uploads/u/1.jpg" }))).toEqual({
      name: "Chana Masala",
      cuisine: "indian",
      description: "Chickpeas simmered in a spiced tomato and onion gravy.",
      prepTimeMinutes: 15,
      cookTimeMinutes: 35,
      servings: 4,
      dietary: ["vegan"],
      ingredients: [{ amount: "800", unit: "g", name: "chickpeas" }],
      steps: ["Simmer the chickpeas in the gravy."],
      imageKey: "uploads/u/1.jpg",
    });
  });

  it("stores the cuisine and the tags in lower case, so the search filters match", () => {
    const input = formToRecipeInput(valid({ cuisine: "Middle Eastern", dietary: ["Vegan", "vegan", "Nut-Free"] }));
    expect(input.cuisine).toBe("middle eastern");
    expect(input.dietary).toEqual(["vegan", "nut-free"]);
  });

  it("leaves imageKey out when the photo was removed, because a PUT replaces the recipe", () => {
    expect(formToRecipeInput(valid())).not.toHaveProperty("imageKey");
    expect(formToRecipeInput(valid({ imageKey: "" }))).not.toHaveProperty("imageKey");
  });

  it("round-trips a stored recipe without changes", () => {
    const recipe = recipeFixture({ imageKey: "uploads/u/1.jpg" });
    const input = formToRecipeInput(recipeToForm(recipe));
    expect(input).toEqual({
      name: recipe.name,
      cuisine: recipe.cuisine,
      description: recipe.description,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      servings: recipe.servings,
      dietary: recipe.dietary,
      ingredients: recipe.ingredients,
      steps: recipe.steps,
      imageKey: recipe.imageKey,
    });
  });
});
