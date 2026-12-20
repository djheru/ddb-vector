import type { Comment, Recipe } from "../../src/api/types";

/** The signed-in cook of the specs. The mock auth client reads this shape. */
export const TEST_USER = { userId: "user-ada", name: "Ada Okafor", email: "ada@example.com" } as const;
export const OTHER_USER = { userId: "user-ben", name: "Ben Ruiz", email: "ben@example.com" } as const;

type IngredientRow = readonly [amount: string, unit: string, name: string];

interface Seed {
  readonly id: string;
  readonly name: string;
  readonly cuisine: string;
  readonly dietary: readonly string[];
  readonly prep: number;
  readonly cook: number;
  readonly servings: number;
  readonly description: string;
  readonly ingredients: readonly IngredientRow[];
  readonly steps: readonly string[];
}

// Twelve recipes for the mock API of the specs: no photos, no ratings. They are the demo
// recipes of the first seeder. The seed file of a stage is scripts/data/catalog.json.
const SEEDS: readonly Seed[] = [
  {
    id: "spicy-chicken-stew",
    name: "Spicy Chicken Stew",
    cuisine: "mexican",
    dietary: ["gluten-free"],
    prep: 15,
    cook: 45,
    servings: 4,
    description: "A fiery, slow-simmered chicken stew with chipotle peppers and roasted tomatoes.",
    ingredients: [
      ["600", "g", "chicken thighs"],
      ["2", "pieces", "chipotle peppers"],
      ["400", "g", "roasted tomatoes"],
      ["1", "large", "white onion"],
    ],
    steps: [
      "Brown the chicken thighs in a heavy pot over high heat.",
      "Add the onion, chipotle peppers, and roasted tomatoes, then stir well.",
      "Cover and simmer for 40 minutes until the chicken pulls apart.",
    ],
  },
  {
    id: "chicken-tinga-tacos",
    name: "Chicken Tinga Tacos",
    cuisine: "mexican",
    dietary: ["dairy-free"],
    prep: 20,
    cook: 30,
    servings: 4,
    description: "Shredded chicken braised in a smoky chipotle tomato sauce, served on corn tortillas.",
    ingredients: [
      ["500", "g", "chicken breast"],
      ["3", "tbsp", "chipotle in adobo"],
      ["12", "pieces", "corn tortillas"],
    ],
    steps: [
      "Poach the chicken breast, then shred it with two forks.",
      "Simmer the chicken in the chipotle and tomato sauce for 15 minutes.",
      "Warm the tortillas and fill them with the chicken.",
    ],
  },
  {
    id: "black-bean-enchiladas",
    name: "Black Bean Enchiladas",
    cuisine: "mexican",
    dietary: ["vegetarian"],
    prep: 25,
    cook: 25,
    servings: 6,
    description: "Corn tortillas rolled around spiced black beans, baked under red chile sauce and cheese.",
    ingredients: [
      ["400", "g", "black beans"],
      ["500", "ml", "red chile sauce"],
      ["12", "pieces", "corn tortillas"],
      ["200", "g", "melting cheese"],
    ],
    steps: [
      "Mash half of the black beans with cumin and garlic.",
      "Roll the beans in the tortillas and set them in a baking dish.",
      "Cover with the sauce and cheese, then bake for 25 minutes.",
    ],
  },
  {
    id: "spaghetti-carbonara",
    name: "Spaghetti Carbonara",
    cuisine: "italian",
    dietary: [],
    prep: 10,
    cook: 20,
    servings: 4,
    description: "Classic Roman pasta with eggs, pecorino cheese, pancetta, and black pepper.",
    ingredients: [
      ["400", "g", "spaghetti"],
      ["200", "g", "pancetta"],
      ["6", "large", "egg yolks"],
      ["100", "g", "pecorino romano"],
    ],
    steps: [
      "Boil the spaghetti in well-salted water until just tender.",
      "Crisp the pancetta in a wide pan over medium heat.",
      "Whisk the egg yolks with the pecorino and plenty of black pepper.",
      "Off the heat, toss the pasta with the pancetta and the egg mixture.",
    ],
  },
  {
    id: "margherita-pizza",
    name: "Margherita Pizza",
    cuisine: "italian",
    dietary: ["vegetarian"],
    prep: 90,
    cook: 12,
    servings: 2,
    description: "Neapolitan-style pizza with tomato, fresh mozzarella, and basil on a blistered crust.",
    ingredients: [
      ["300", "g", "pizza dough"],
      ["150", "g", "crushed tomatoes"],
      ["125", "g", "fresh mozzarella"],
      ["1", "handful", "basil leaves"],
    ],
    steps: [
      "Heat the oven and a baking stone as hot as the oven goes.",
      "Stretch the dough, then spread the tomatoes and the mozzarella over it.",
      "Bake until the crust blisters, then finish with the basil.",
    ],
  },
  {
    id: "mushroom-risotto",
    name: "Mushroom Risotto",
    cuisine: "italian",
    dietary: ["vegetarian", "gluten-free"],
    prep: 15,
    cook: 35,
    servings: 4,
    description: "Creamy arborio rice slowly stirred with porcini mushrooms, white wine, and parmesan.",
    ingredients: [
      ["320", "g", "arborio rice"],
      ["30", "g", "dried porcini"],
      ["150", "ml", "white wine"],
      ["60", "g", "parmesan"],
    ],
    steps: [
      "Soak the porcini in hot water and keep the soaking liquid.",
      "Toast the rice, add the wine, then add hot stock one ladle at a time.",
      "Stir in the mushrooms and the parmesan, then rest for two minutes.",
    ],
  },
  {
    id: "chicken-teriyaki-bowl",
    name: "Chicken Teriyaki Bowl",
    cuisine: "japanese",
    dietary: ["dairy-free"],
    prep: 15,
    cook: 15,
    servings: 2,
    description: "Glazed chicken over steamed rice with a sweet soy and mirin teriyaki sauce.",
    ingredients: [
      ["300", "g", "chicken thighs"],
      ["4", "tbsp", "soy sauce"],
      ["3", "tbsp", "mirin"],
      ["300", "g", "steamed rice"],
    ],
    steps: [
      "Sear the chicken skin side down until the skin is crisp.",
      "Add the soy sauce and the mirin, then reduce to a glaze.",
      "Slice the chicken and serve it over the rice.",
    ],
  },
  {
    id: "vegetable-miso-ramen",
    name: "Vegetable Miso Ramen",
    cuisine: "japanese",
    dietary: ["vegan"],
    prep: 20,
    cook: 30,
    servings: 2,
    description: "Rich miso broth with ramen noodles, charred corn, bok choy, and soft tofu.",
    ingredients: [
      ["3", "tbsp", "white miso"],
      ["200", "g", "ramen noodles"],
      ["2", "heads", "bok choy"],
      ["150", "g", "soft tofu"],
    ],
    steps: [
      "Simmer the stock with ginger and garlic for 20 minutes.",
      "Whisk the miso into the broth off the heat.",
      "Cook the noodles, then top the bowls with corn, bok choy, and tofu.",
    ],
  },
  {
    id: "chana-masala",
    name: "Chana Masala",
    cuisine: "indian",
    dietary: ["vegan", "gluten-free"],
    prep: 15,
    cook: 35,
    servings: 4,
    description: "Chickpeas simmered in a spiced tomato and onion gravy with garam masala and ginger.",
    ingredients: [
      ["800", "g", "chickpeas"],
      ["400", "g", "chopped tomatoes"],
      ["2", "tsp", "garam masala"],
      ["30", "g", "fresh ginger"],
    ],
    steps: [
      "Cook the onion slowly until it is deep golden.",
      "Add the ginger, the spices, and the tomatoes, then cook to a thick gravy.",
      "Add the chickpeas and simmer for 20 minutes.",
    ],
  },
  {
    id: "butter-chicken",
    name: "Butter Chicken",
    cuisine: "indian",
    dietary: ["gluten-free"],
    prep: 30,
    cook: 40,
    servings: 4,
    description: "Tandoori-marinated chicken folded into a silky spiced tomato and butter sauce.",
    ingredients: [
      ["700", "g", "chicken thighs"],
      ["150", "g", "yogurt"],
      ["400", "g", "tomato puree"],
      ["60", "g", "butter"],
    ],
    steps: [
      "Marinate the chicken in the yogurt and the spices.",
      "Grill the chicken until the edges char.",
      "Simmer the tomato puree with the butter, then fold in the chicken.",
    ],
  },
  {
    id: "ratatouille",
    name: "Ratatouille",
    cuisine: "french",
    dietary: ["vegan", "gluten-free"],
    prep: 30,
    cook: 60,
    servings: 6,
    description: "Provencal stewed vegetables: eggplant, zucchini, peppers, and tomato with herbs.",
    ingredients: [
      ["1", "large", "eggplant"],
      ["2", "medium", "zucchini"],
      ["2", "pieces", "red peppers"],
      ["500", "g", "ripe tomatoes"],
    ],
    steps: [
      "Cook each vegetable on its own in olive oil until soft.",
      "Combine the vegetables with the tomatoes and the herbs.",
      "Stew gently for 40 minutes, then rest before serving.",
    ],
  },
  {
    id: "greek-salad",
    name: "Greek Salad",
    cuisine: "greek",
    dietary: ["vegetarian", "gluten-free"],
    prep: 15,
    cook: 0,
    servings: 4,
    description: "Tomatoes, cucumber, olives, and feta with oregano and olive oil, no lettuce in sight.",
    ingredients: [
      ["4", "large", "tomatoes"],
      ["1", "whole", "cucumber"],
      ["200", "g", "feta"],
      ["80", "g", "kalamata olives"],
    ],
    steps: [
      "Cut the tomatoes and the cucumber into large pieces.",
      "Add the olives and set the feta on top in one slab.",
      "Dress with olive oil and dried oregano.",
    ],
  },
];

const SEED_CREATED_AT = "2026-12-01T09:00:00.000Z";

const toRecipe = (seed: Seed): Recipe => ({
  recipeId: seed.id,
  name: seed.name,
  cuisine: seed.cuisine,
  dietary: [...seed.dietary],
  prepTimeMinutes: seed.prep,
  cookTimeMinutes: seed.cook,
  servings: seed.servings,
  description: seed.description,
  ingredients: seed.ingredients.map(([amount, unit, name]) => ({ amount, unit, name })),
  steps: [...seed.steps],
  createdAt: SEED_CREATED_AT,
  updatedAt: SEED_CREATED_AT,
  ratingCount: 0,
});

/** A fresh copy for each test, so no test sees another test's changes. */
export const seedRecipes = (): Recipe[] => SEEDS.map(toRecipe);

export const OWNED_RECIPE_ID = "smoky-jollof-rice";

/** A recipe that TEST_USER owns, with a photo and ratings. */
export const ownedRecipe = (): Recipe => ({
  recipeId: OWNED_RECIPE_ID,
  name: "Smoky Jollof Rice",
  cuisine: "nigerian",
  dietary: ["vegan"],
  prepTimeMinutes: 20,
  cookTimeMinutes: 50,
  servings: 6,
  description: "Long-grain rice cooked down in a roasted pepper and tomato base until the bottom catches.",
  ingredients: [
    { amount: "500", unit: "g", name: "long-grain rice" },
    { amount: "4", unit: "pieces", name: "red bell peppers" },
    { amount: "2", unit: "pieces", name: "scotch bonnet peppers" },
    { amount: "400", unit: "g", name: "plum tomatoes" },
  ],
  steps: [
    "Roast the peppers and the tomatoes, then blend them smooth.",
    "Fry the blend in oil until it darkens and the oil rises.",
    "Add the rice and the stock, cover tightly, and steam on low heat.",
  ],
  imageKey: "uploads/user-ada/jollof.jpg",
  imageUrl: "/images/pantry.jpg",
  ownerId: TEST_USER.userId,
  ownerName: TEST_USER.name,
  createdAt: "2026-12-10T18:30:00.000Z",
  updatedAt: "2026-12-10T18:30:00.000Z",
  ratingCount: 3,
  ratingAverage: 4.7,
});

export const seedComments = (): Comment[] => [
  {
    commentId: "comment-2",
    recipeId: "spaghetti-carbonara",
    authorId: OTHER_USER.userId,
    authorName: OTHER_USER.name,
    body: "Take the pan fully off the heat before the eggs go in. It changed everything for me.",
    createdAt: "2026-12-12T19:05:00.000Z",
  },
  {
    commentId: "comment-1",
    recipeId: "spaghetti-carbonara",
    authorId: TEST_USER.userId,
    authorName: TEST_USER.name,
    body: "Guanciale instead of pancetta if you can find it.",
    createdAt: "2026-12-11T12:40:00.000Z",
  },
];
