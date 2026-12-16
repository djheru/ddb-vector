import { z } from "zod";
import type { Recipe, RecipeInput } from "../api/types";
import { CUISINE_PATTERN } from "./cuisines";

// Bounds mirror openapi/openapi.yaml. The gateway and the handler check them
// again; the form checks first so the cook sees the problem next to the field.
export const RECIPE_LIMITS = {
  name: { min: 2, max: 200 },
  cuisine: { min: 2, max: 100 },
  description: { min: 10, max: 2000 },
  minutes: { min: 0, max: 10080 },
  servings: { min: 1, max: 1000 },
  dietaryTag: { min: 2, max: 50 },
  dietaryItems: { max: 20 },
  ingredientName: { min: 2, max: 100 },
  ingredientAmount: { min: 1, max: 20 },
  ingredientUnit: { min: 1, max: 30 },
  ingredients: { min: 1, max: 100 },
  step: { min: 5, max: 1000 },
  steps: { min: 1, max: 50 },
} as const;

export const DIETARY_SUGGESTIONS = [
  "vegetarian",
  "vegan",
  "gluten-free",
  "dairy-free",
  "pescatarian",
] as const;

const text = (label: string, { min, max }: { min: number; max: number }) =>
  z
    .string()
    .trim()
    .min(min, min === 1 ? `Enter ${label}.` : `Use at least ${min} characters for ${label}.`)
    .max(max, `Keep ${label} under ${max + 1} characters.`);

const wholeNumber = (label: string, { min, max }: { min: number; max: number }) =>
  z
    .number({ error: `Enter ${label} as a whole number.` })
    .int(`Enter ${label} as a whole number.`)
    .min(min, `${label.charAt(0).toUpperCase()}${label.slice(1)} cannot be less than ${min}.`)
    .max(max, `${label.charAt(0).toUpperCase()}${label.slice(1)} cannot be more than ${max}.`);

const LETTERS_MESSAGE = "Use letters, spaces, and hyphens only.";

export const dietaryTagSchema = text("a dietary tag", RECIPE_LIMITS.dietaryTag).regex(
  CUISINE_PATTERN,
  LETTERS_MESSAGE,
);

export const recipeFormSchema = z.object({
  name: text("the name", RECIPE_LIMITS.name),
  cuisine: text("the cuisine", RECIPE_LIMITS.cuisine).regex(CUISINE_PATTERN, LETTERS_MESSAGE),
  description: text("the description", RECIPE_LIMITS.description),
  prepTimeMinutes: wholeNumber("prep time", RECIPE_LIMITS.minutes),
  cookTimeMinutes: wholeNumber("cook time", RECIPE_LIMITS.minutes),
  servings: wholeNumber("servings", RECIPE_LIMITS.servings),
  dietary: z
    .array(dietaryTagSchema)
    .max(RECIPE_LIMITS.dietaryItems.max, `Use at most ${RECIPE_LIMITS.dietaryItems.max} tags.`),
  ingredients: z
    .array(
      z.object({
        amount: text("an amount", RECIPE_LIMITS.ingredientAmount),
        unit: text("a unit", RECIPE_LIMITS.ingredientUnit),
        name: text("the ingredient", RECIPE_LIMITS.ingredientName),
      }),
    )
    .min(RECIPE_LIMITS.ingredients.min, "Add at least one ingredient.")
    .max(RECIPE_LIMITS.ingredients.max, `Use at most ${RECIPE_LIMITS.ingredients.max} ingredients.`),
  // Field arrays hold objects, so each step is wrapped.
  steps: z
    .array(z.object({ text: text("the step", RECIPE_LIMITS.step) }))
    .min(RECIPE_LIMITS.steps.min, "Add at least one step.")
    .max(RECIPE_LIMITS.steps.max, `Use at most ${RECIPE_LIMITS.steps.max} steps.`),
  imageKey: z.string().optional(),
});

export type RecipeFormValues = z.infer<typeof recipeFormSchema>;

const DEFAULT_PREP_MINUTES = 10;
const DEFAULT_COOK_MINUTES = 20;
const DEFAULT_SERVINGS = 4;

export const emptyRecipeForm = (): RecipeFormValues => ({
  name: "",
  cuisine: "",
  description: "",
  prepTimeMinutes: DEFAULT_PREP_MINUTES,
  cookTimeMinutes: DEFAULT_COOK_MINUTES,
  servings: DEFAULT_SERVINGS,
  dietary: [],
  ingredients: [{ amount: "", unit: "", name: "" }],
  steps: [{ text: "" }],
});

export const recipeToForm = (recipe: Recipe): RecipeFormValues => ({
  name: recipe.name,
  cuisine: recipe.cuisine,
  description: recipe.description,
  prepTimeMinutes: recipe.prepTimeMinutes ?? 0,
  cookTimeMinutes: recipe.cookTimeMinutes ?? 0,
  servings: recipe.servings ?? RECIPE_LIMITS.servings.min,
  dietary: recipe.dietary ?? [],
  ingredients: recipe.ingredients.map(({ amount, unit, name }) => ({ amount, unit, name })),
  steps: recipe.steps.map((step) => ({ text: step })),
  ...(recipe.imageKey !== undefined && { imageKey: recipe.imageKey }),
});

/**
 * The request body. Cuisine and tags are stored in lower case so the search
 * filters match them. A PUT replaces the recipe, so a missing imageKey removes
 * the photo.
 */
export const formToRecipeInput = (values: RecipeFormValues): RecipeInput => ({
  name: values.name,
  cuisine: values.cuisine.toLowerCase(),
  description: values.description,
  prepTimeMinutes: values.prepTimeMinutes,
  cookTimeMinutes: values.cookTimeMinutes,
  servings: values.servings,
  dietary: [...new Set(values.dietary.map((tag) => tag.toLowerCase()))],
  ingredients: values.ingredients,
  steps: values.steps.map((step) => step.text),
  ...(values.imageKey !== undefined && values.imageKey !== "" && { imageKey: values.imageKey }),
});
