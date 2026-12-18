import { describe, expect, it } from "vitest";
import { validateRecipeInput } from "../../functions/shared/types";
import {
  chooseCuisine,
  convertBasedCookingRecipe,
  FALLBACK_CUISINE,
  findLeaks,
  parseIngredient,
  parseMinutes,
  parseServings,
  plainText,
  REVIEWED_CUISINE_SLUGS,
  REVIEWED_SLUGS,
} from "../../scripts/based-cooking";
import type { Conversion, ConvertedRecipe, SkippedRecipe } from "../../scripts/based-cooking";
import { CORRECTIONS_BY_SLUG, ESTIMATED_FIELDS, ESTIMATES_BY_SLUG } from "../../scripts/based-cooking-estimates";

const AUTHOR = "Dana Example";

const source = (body: string, frontMatter = "title: Test Stew\ntags: ['beef', 'stew', 'german']") =>
  ({
    slug: "test-stew",
    markdown: `---\n${frontMatter}\ndate: 2022-02-20\nauthor: "${AUTHOR}"\n---\n\n${body}`,
    authorNames: [AUTHOR],
  }) as const;

const BODY = `![stew](/pix/test-stew.webp)

A slow stew for a cold day. It goes well with [bread](/bread).

- ⏲️ Prep time: 10 min
- 🍳 Cook time: 1 hr 30 min
- 🍽️ Servings: 4-6

## Ingredients

- 500g beef, cubed
- 2 onions
- Salt

## Directions

1. Brown the beef in a heavy pot.
2. Add the onions and cook them until soft.
3. Simmer for 90 minutes.
`;

const converted = (conversion: Conversion): ConvertedRecipe => {
  if (conversion.kind !== "converted") {
    throw new Error(`expected a recipe, got ${conversion.reason}: ${conversion.detail}`);
  }
  return conversion;
};

const skipped = (conversion: Conversion): SkippedRecipe => {
  if (conversion.kind !== "skipped") throw new Error("expected a skipped recipe");
  return conversion;
};

const allText = (conversion: ConvertedRecipe): string => JSON.stringify(conversion.recipe);

describe("convertBasedCookingRecipe", () => {
  it("builds a recipe that the API accepts", () => {
    const { recipe } = converted(convertBasedCookingRecipe(source(BODY)));

    expect(validateRecipeInput(recipe)).toEqual({ ok: true, recipe });
    expect(recipe).toEqual({
      name: "Test Stew",
      cuisine: "german",
      description: "A slow stew for a cold day. It goes well with bread.",
      prepTimeMinutes: 10,
      cookTimeMinutes: 90,
      servings: 4,
      ingredients: [
        { amount: "500", unit: "g", name: "beef, cubed" },
        { amount: "2", unit: "pieces", name: "onions" },
        { amount: "as", unit: "needed", name: "Salt" },
      ],
      steps: [
        "Brown the beef in a heavy pot.",
        "Add the onions and cook them until soft.",
        "Simmer for 90 minutes.",
      ],
    });
  });

  it("never copies the author of the front matter", () => {
    const conversion = converted(convertBasedCookingRecipe(source(BODY)));

    expect(allText(conversion)).not.toContain(AUTHOR);
    expect(conversion.recipe).not.toHaveProperty("author");
  });

  it("claims no dietary tag, because the source tags are not reliable", () => {
    const tagged = source(BODY, "title: Test Stew\ntags: ['fasting', 'cheesefare', 'vegan']");

    expect(converted(convertBasedCookingRecipe(tagged)).recipe.dietary).toBeUndefined();
  });

  it.each([
    ["Credits to creator of recipe, Sam Cook, [(original recipe)](https://example.com/stew)."],
    ["Originally published on [Good Stews](https://example.com/stew)."],
    ["Adapted from [A Video Cook](https://example.com/watch) with fewer steps."],
    ["This recipe is derived from [Another Cook](https://example.com/watch)."],
    ["This recipe is a simplified version of [Sam's Stew](https://example.com/watch)."],
    ["This recipe is a modification of the Stew House recipe by Sam Cook."],
    ["I found it in a newspaper a while back and thought that I would share it."],
    ["This is a stew recipe that I got from a restaurant in my neighborhood."],
    ["A tasty stew. Recipe taken from a monastery kitchen."],
  ])("leaves out a recipe that credits another source: %s", (credit) => {
    const conversion = skipped(convertBasedCookingRecipe(source(`${credit}\n\n${BODY}`)));

    expect(conversion.reason).toBe("third-party-source");
  });

  it("does not take an ordinary sentence for a credit", () => {
    const body = BODY.replace(
      "A slow stew for a cold day.",
      "A practical recipe from simple ingredients, inspired by a pub lunch.",
    );

    expect(convertBasedCookingRecipe(source(body)).kind).toBe("converted");
  });

  it.each([
    ["3. Simmer for 90 minutes. Once taken from the heat, let it rest."],
    ["3. Simmer for 90 minutes. I found this cut in a small shop."],
  ])("does not take an ordinary step for a credit: %s", (step) => {
    const body = BODY.replace("3. Simmer for 90 minutes.", step);

    expect(convertBasedCookingRecipe(source(body)).kind).toBe("converted");
  });

  it.each([
    ["Recipe submitted by Dana. Good with rice."],
    ["Follow me at https://example.com/dana for more."],
    ["Donate: bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh"],
    ["If you like it, support me on Patreon."],
    ["Questions go to dana@example.com."],
  ])("removes a sentence that is a contributor credit or a donation request: %s", (sentence) => {
    const body = BODY.replace("A slow stew for a cold day.", `A slow stew for a cold day. ${sentence}`);
    const conversion = converted(convertBasedCookingRecipe(source(body)));

    expect(conversion.recipe.description).toContain("A slow stew for a cold day.");
    expect(findLeaks(conversion.recipe, [AUTHOR])).toEqual([]);
    expect(conversion.recipe.description).not.toMatch(/submitted|Follow me|Donate|Patreon|example\.com/);
  });

  it("removes a credit sentence from a step and keeps the instruction", () => {
    const body = BODY.replace(
      "3. Simmer for 90 minutes.",
      "3. Simmer for 90 minutes. Tip jar: https://example.com/donate",
    );
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.steps[2]).toBe("Simmer for 90 minutes.");
  });

  it.each([
    ["Author's recipe."],
    ["The recipe that started this very site."],
    ["This page will hold more ways to make a stew."],
    ["Feel free to suggest more, as the homepage says."],
    ["More stews are on based.cooking."],
    ["Ignore the fact that the photo shows a soup."],
    ["The picture gives you an idea of the thickness."],
  ])("removes a sentence about the source site or a photo that is not there: %s", (sentence) => {
    const body = BODY.replace("A slow stew for a cold day.", `A slow stew for a cold day. ${sentence}`);
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.description).toBe("A slow stew for a cold day. It goes well with bread.");
  });

  it("removes a note about a photo from a step and keeps the instruction", () => {
    const body = BODY.replace("3. Simmer for 90 minutes.", "3. Simmer it without the lid (as in the photo). Serve it hot.");
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.steps[2]).toBe("Simmer it without the lid. Serve it hot.");
  });

  it("warns about a step that still points at a photo", () => {
    const body = BODY.replace("3. Simmer for 90 minutes.", "3. Shape the dumplings as the picture shows.");
    const conversion = converted(convertBasedCookingRecipe(source(body)));

    expect(conversion.recipe.steps[2]).toBe("Shape the dumplings as the picture shows.");
    expect(conversion.warnings).toEqual(["step points at a photo: Shape the dumplings as the picture shows."]);
  });

  it("ends a description with a full stop when its last words pointed at a photo", () => {
    const body = BODY.replace(
      "A slow stew for a cold day. It goes well with [bread](/bread).",
      "This is a stew that you make in a heavy pot:\n\n![pot](/pix/pot.webp)",
    );
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.description).toBe("This is a stew that you make in a heavy pot.");
  });

  it("reads the times and the servings from lines that are not list items", () => {
    const body = BODY.replace("- ⏲️ Prep time", "⏲️ Prep time")
      .replace("- 🍳 Cook time", "🍳 Cook time")
      .replace("- 🍽️ Servings", "🍽️ Servings");
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe).toMatchObject({ prepTimeMinutes: 10, cookTimeMinutes: 90, servings: 4 });
    expect(recipe.description).toBe("A slow stew for a cold day. It goes well with bread.");
  });

  it("reads the other spellings of the time and servings labels", () => {
    const body = BODY.replace("- ⏲️ Prep time: 10 min", "Preparation time: 10 Minutes")
      .replace("- 🍳 Cook time: 1 hr 30 min", "Cooking time: ~10 to 20 minutes")
      .replace("- 🍽️ Servings: 4-6", "Serves 3 to 5.");
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe).toMatchObject({ prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 3 });
    expect(recipe.description).toBe("A slow stew for a cold day. It goes well with bread.");
  });

  it("keeps a yield that is not a number of servings out of the description", () => {
    const body = BODY.replace("- 🍽️ Servings: 4-6", "🍽️ Servings: 4 patties");
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.servings).toBeUndefined();
    expect(recipe.description).toBe("A slow stew for a cold day. It goes well with bread.");
  });

  it("keeps a sentence that only starts like a servings line", () => {
    const body = BODY.replace("- 🍽️ Servings: 4-6", "Serves around 3 people, or 4 with more rice.");
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.servings).toBeUndefined();
    expect(recipe.description).toContain("Serves around 3 people, or 4 with more rice.");
  });

  it("leaves out a recipe whose text still names its author", () => {
    const body = BODY.replace("A slow stew for a cold day.", `The house stew of ${AUTHOR}, made weekly.`);
    const conversion = skipped(convertBasedCookingRecipe(source(body)));

    expect(conversion.reason).toBe("credit-in-text");
  });

  it("removes the name of the author from a possessive title", () => {
    const named = { ...source(BODY, "title: Dana's Fast Stew\ntags: ['stew']"), authorNames: ["Dana"] };

    expect(converted(convertBasedCookingRecipe(named)).recipe.name).toBe("Fast Stew");
  });

  it("removes a short form of the name of the author from a possessive title, and says so", () => {
    const named = { ...source(BODY, "title: Dan's Fast Stew\ntags: ['stew']"), authorNames: ["danastews"] };
    const conversion = converted(convertBasedCookingRecipe(named));

    expect(conversion.recipe.name).toBe("Fast Stew");
    expect(conversion.warnings).toEqual(["name changed: Dan's Fast Stew to Fast Stew"]);
  });

  it("keeps a possessive title that does not name the author", () => {
    const named = source(BODY, "title: Shepherd's Fast Stew\ntags: ['stew']");

    expect(converted(convertBasedCookingRecipe(named)).recipe.name).toBe("Shepherd's Fast Stew");
  });

  it("writes a description from the ingredients when the source has none", () => {
    const body = BODY.replace("A slow stew for a cold day. It goes well with [bread](/bread).\n", "");
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.description).toBe("Test Stew made with beef, onions, and salt.");
  });

  it("keeps the group of an ingredient and the part of a step", () => {
    const body = `## Ingredients

### For the sauce:

- 2 tbsp butter

- Dough:
  - 250 g flour
  - a pinch of salt

## Directions

### Prepare the sauce

1. Melt the butter.
2. Mix.

### Bake

1. Bake for 20 minutes.
   - Turn it once.
`;
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.ingredients).toEqual([
      { amount: "2", unit: "tbsp", name: "butter (sauce)" },
      { amount: "250", unit: "g", name: "flour (dough)" },
      { amount: "1", unit: "pinch", name: "salt (dough)" },
    ]);
    expect(recipe.steps).toEqual([
      "Prepare the sauce: Melt the butter. Mix.",
      "Bake: Bake for 20 minutes. Turn it once.",
    ]);
  });

  it("reads directions that are plain lines or bullets", () => {
    const body = `## Ingredients

- 1 l milk

## Directions

Heat the milk to 80°C.
Let it cool down.

- Store it in the fridge.
`;
    const { recipe } = converted(convertBasedCookingRecipe(source(body)));

    expect(recipe.steps).toEqual(["Heat the milk to 80°C.", "Let it cool down.", "Store it in the fridge."]);
  });

  it("drops the sections that the recipe model has no place for and reports them", () => {
    const body = `${BODY}\n## Notes\n\n- Use any pot.\n\n## Equipment\n\n- A pot\n`;
    const conversion = converted(convertBasedCookingRecipe(source(body)));

    expect(conversion.droppedSections).toEqual(["Notes", "Equipment"]);
    expect(allText(conversion)).not.toContain("Use any pot");
  });

  it.each([
    ["no-ingredients", "## Directions\n\n1. Stir the pot well.\n"],
    ["no-steps", "## Ingredients\n\n- 2 onions\n"],
  ])("leaves out a recipe with %s", (reason, body) => {
    expect(skipped(convertBasedCookingRecipe(source(body))).reason).toBe(reason);
  });

  it.each([
    ["gypsy-soup", "held-for-review"],
    ["diannes-southwest-salad", "third-party-source"],
  ])("leaves out %s, which the review table names", (slug, reason) => {
    const conversion = skipped(convertBasedCookingRecipe({ ...source(BODY), slug }));

    expect(conversion.reason).toBe(reason);
    expect(conversion.detail.length).toBeGreaterThan(0);
  });

  it("changes the source text of a recipe that the patch table names", () => {
    const body = BODY.replace(
      "A slow stew for a cold day.",
      "Oats are eaten raw to retain more nutrients like testosterone.",
    );
    // Empty estimate and correction tables: the test body does not have the times of the real file.
    const { recipe, warnings } = converted(
      convertBasedCookingRecipe({ ...source(body), slug: "overnight-oats" }, {}, {}),
    );

    expect(recipe.description).toBe("Oats are eaten raw. It goes well with bread.");
    expect(warnings).toEqual([]);
  });

  it("warns about a patch that matches nothing", () => {
    const conversion = converted(convertBasedCookingRecipe({ ...source(BODY), slug: "overnight-oats" }, {}, {}));

    expect(conversion.warnings).toHaveLength(1);
    expect(conversion.warnings[0]).toMatch(/^source patch matched nothing: /);
  });
});

describe("plainText", () => {
  it.each([
    ["![stew](/pix/stew.webp) Good.", "Good."],
    ["Serve with [bread](/bread) and **butter**.", "Serve with bread and butter."],
    ["Remove the membrane ([tutorial](https://example.com/v)).", "Remove the membrane."],
    ["Stir *well* for `5` minutes. <br>", "Stir well for 5 minutes."],
    ["_Stew_ is a dish, and it is _not_ a soup.", "Stew is a dish, and it is not a soup."],
    ["Use the pot_roast_mix as it is.", "Use the pot_roast_mix as it is."],
  ])("%s", (markdown, expected) => {
    expect(plainText(markdown)).toBe(expected);
  });
});

describe("parseIngredient", () => {
  it.each([
    ["500g broccoli", "500", "g", "broccoli"],
    ["1 tablespoon lemon juice", "1", "tbsp", "lemon juice"],
    ["3T neutral oil", "3", "tbsp", "neutral oil"],
    ["2 Tbsp Vegetable Oil", "2", "tbsp", "Vegetable Oil"],
    ["1 1/2 cups warm water", "1 1/2", "cups", "warm water"],
    ["1-1/2 cups cubed cooked chicken", "1-1/2", "cups", "cubed cooked chicken"],
    ["1-2 Broccoli (fresh best, frozen works too)", "1-2", "pieces", "Broccoli (fresh best, frozen works too)"],
    ["½ cup sugar", "½", "cup", "sugar"],
    ["150g (or 1/2 cup) of Butter", "150", "g", "Butter (or 1/2 cup)"],
    ["350g (~12 oz) wheat flour", "350", "g", "wheat flour (~12 oz)"],
    ["1 stick (½ cup / 113g) unsalted butter", "1", "stick", "unsalted butter (½ cup / 113g)"],
    ["1 1/2 cups / 300 grams peas (dried green split)", "1 1/2", "cups", "peas (dried green split) (300 grams)"],
    ["2 (14 oz) cans tomatoes", "2", "cans", "tomatoes (14 oz)"],
    ["150 ml of fresh water", "150", "ml", "fresh water"],
    ["3.3 lbs pork shoulder", "3.3", "lbs", "pork shoulder"],
    ["30g+ Butter", "30+", "g", "Butter"],
    ["~4 small pinches of cheese.", "~4", "pieces", "small pinches of cheese"],
    ["4 Green Cardamom", "4", "pieces", "Green Cardamom"],
    ["**2 kg** of pork loin", "2", "kg", "pork loin"],
    ["Spaghetti: 320 g | 11 oz", "320", "g", "Spaghetti (11 oz)"],
    ["Eggs: 5", "5", "pieces", "Eggs"],
    ["gingerbread: 5 slices", "5", "slices", "gingerbread"],
    ["Butter (200g)", "200", "g", "Butter"],
    ["a pinch of salt", "1", "pinch", "salt"],
    ["a bay leaf", "1", "pieces", "bay leaf"],
    ["Half a pound of butter.", "1/2", "pound", "butter"],
    ["salt to taste", "to", "taste", "salt"],
    ["Salt and pepper, to taste", "to", "taste", "Salt and pepper"],
    ["Extra Virgin Olive Oil", "as", "needed", "Extra Virgin Olive Oil"],
    ["Onions (4g per sausage)", "as", "needed", "Onions (4g per sausage)"],
    ["400g Pizza dough (bought or from [Pizza Dough](/pizza-dough))", "400", "g", "Pizza dough (bought or from Pizza Dough)"],
    ["All-purpose flour 3 cups", "3", "cups", "All-purpose flour"],
    ["Olive oil – 5 tablespoons", "5", "tbsp", "Olive oil"],
    ["Boneless Chicken 1/2lb, cubed", "1/2", "lb", "Boneless Chicken (cubed)"],
    ["Cream 4tbsp (or cashew paste)", "4", "tbsp", "Cream (or cashew paste)"],
    ["Chickpeas, 400g ( drained )", "400", "g", "Chickpeas (drained)"],
    ["Apricot jam (about 300 g | 10 oz)", "about 300", "g", "Apricot jam (10 oz)"],
    [".5 TB ground allspice", ".5", "tbsp", "ground allspice"],
    ["~ 1 kg (~2.2lb) of potatoes", "~1", "kg", "potatoes (~2.2lb)"],
    ["1 or 2 onions", "1 or 2", "pieces", "onions"],
    ["1 x Seasoned Meat package", "1", "pieces", "Seasoned Meat package"],
    ["2 Cloves", "2", "pieces", "Cloves"],
    ["2 pcs salmon fillet", "2", "pieces", "salmon fillet"],
    ["1 handfull fresh cilantro", "1", "handful", "fresh cilantro"],
    ["1 spoonful of salt", "1", "spoonful", "salt"],
    ["Dash of Tumeric Powder", "1", "dash", "Tumeric Powder"],
    ["(Optional) 6 artichokes, chopped", "6", "pieces", "artichokes, chopped (optional)"],
    ["Chocolate (70 g) (optional)", "70", "g", "Chocolate (optional)"],
    ["Pecorino Romano (grated)(optional)", "as", "needed", "Pecorino Romano (grated) (optional)"],
  ])("%s", (line, amount, unit, name) => {
    expect(parseIngredient(line)).toEqual({ amount, unit, name });
  });

  it.each([
    ["Juice of 1 lemon"],
    ["Chinese 5 Spice"],
    ["2 x 400g tinned chopped tomatoes"],
    ["1/4 cup + 1/2 tsp Lime Juice, divided"],
    ["3 or four spoons of cocoa powder"],
    ["Bacon, enough to give at least 2 tablespoons of drippings"],
  ])("keeps a line with a quantity that it cannot read as it is written: %s", (line) => {
    const ingredient = parseIngredient(line);

    expect(`${ingredient?.amount} ${ingredient?.unit} ${ingredient?.name}`).toBe(line);
  });

  it("drops the note of a line that is too long for a name", () => {
    const note = "quality does not matter here, and you can argue that very ripe fruit is better because it has more sugar";

    expect(parseIngredient(`2 pears (${note})`)).toEqual({ amount: "2", unit: "pieces", name: "pears" });
    expect(parseIngredient(`tortillas. ${note}`)).toEqual({ amount: "as", unit: "needed", name: "tortillas" });
  });

  it("gives no ingredient for a line with no name", () => {
    expect(parseIngredient("**")).toBeUndefined();
  });

  it("keeps every part inside the limits of the API", () => {
    const ingredient = parseIngredient(`2 cups ${"very ".repeat(40)}ripe tomatoes`);

    expect(ingredient?.name.length).toBeLessThanOrEqual(100);
    expect(ingredient?.name.endsWith("…")).toBe(true);
  });
});

describe("parseMinutes", () => {
  it.each([
    ["10 min", 10],
    ["25 minutes", 25],
    ["45 mins", 45],
    ["30min", 30],
    ["20 min.", 20],
    ["~15 min", 15],
    ["2 hours", 120],
    ["1 hour", 60],
    ["1.5 hours", 90],
    ["2 h", 120],
    ["1 hr 30 min", 90],
    ["1 h 15 min", 75],
    ["at least 4 hours", 240],
    // A range gives its upper end: a time filter must not promise too little.
    ["20-30 min", 30],
    ["2-3 hours", 180],
    ["45 min to 1 hour", 60],
  ])("%s", (text, minutes) => {
    expect(parseMinutes(text)).toBe(minutes);
  });

  it.each([["10 min (plus 8+ hours marinating)"], ["~5 minutes + ingredients prep time"], ["3 days"], ["a while"], [""]])(
    "gives no time for text that it cannot read exactly: %s",
    (text) => {
      expect(parseMinutes(text)).toBeUndefined();
    },
  );
});

describe("parseServings", () => {
  it.each([
    ["4", 4],
    // A range gives its lower end: a servings filter must not promise too much.
    ["4-6", 4],
    ["2 - 3", 2],
    ["3 to 5", 3],
    ["6+", 6],
    ["4 people", 4],
    ["12 (approximately)", 12],
  ])("%s", (text, servings) => {
    expect(parseServings(text)).toBe(servings);
  });

  it.each([["Depends"], ["An average-sized mason jar."], ["1/2"], ["0"], [""]])("gives no number for: %s", (text) => {
    expect(parseServings(text)).toBeUndefined();
  });
});

describe("chooseCuisine", () => {
  it.each([
    ["Carbonara", ["italian", "pasta"], "italian"],
    ["Shepherd's Pie", ["english", "beef"], "british"],
    ["Poutine", ["quebec", "potato"], "canadian"],
    ["Cochinita Pibil", ["yucatecan", "pork"], "mexican"],
    // A country comes before a region.
    ["Greek Salad", ["mediterranean", "greek"], "greek"],
    // A cuisine that the title names comes before the tag order.
    ["Lithuanian Cold Borscht", ["russian", "lithuanian"], "lithuanian"],
    ["Stir Fry", ["asian", "quick"], "asian"],
    ["Bread", ["basic", "bread"], FALLBACK_CUISINE],
  ])("%s %j", (title, tags, cuisine) => {
    expect(chooseCuisine({ slug: "unlisted-slug", title, tags })).toBe(cuisine);
  });

  it("uses the reviewed table for a dish with no cuisine tag", () => {
    expect(chooseCuisine({ slug: "tzatziki", title: "Tzatziki", tags: ["basic"] })).toBe("greek");
  });

  it("names only cuisines that the API accepts in the reviewed table", () => {
    for (const slug of REVIEWED_CUISINE_SLUGS) {
      expect(chooseCuisine({ slug, title: "", tags: [] })).toMatch(/^[a-zA-Z][a-zA-Z\s-]+$/);
      expect(chooseCuisine({ slug, title: "", tags: [] })).not.toBe(FALLBACK_CUISINE);
    }
    expect(REVIEWED_CUISINE_SLUGS).toContain("carbonade");
    expect(REVIEWED_CUISINE_SLUGS).toContain("nashville-chicken");
  });
});

describe("estimates", () => {
  const FACTS = /^- (?:⏲️|🍳|🍽️) .*\n/gmu;
  const NO_FACTS_BODY = BODY.replace(FACTS, "");
  const PREP_ONLY_BODY = BODY.replace(/^- (?:🍳|🍽️) .*\n/gmu, "");

  it("takes a missing time and a missing number of servings from the table", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(NO_FACTS_BODY), {
        "test-stew": { prepTimeMinutes: 15, cookTimeMinutes: 95, servings: 4 },
      }),
    );

    expect(conversion.recipe).toMatchObject({ prepTimeMinutes: 15, cookTimeMinutes: 95, servings: 4 });
    expect(conversion.estimated).toEqual(["prepTimeMinutes", "cookTimeMinutes", "servings"]);
    expect(conversion.warnings).toEqual([]);
  });

  it("takes only the value that the file does not give", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(PREP_ONLY_BODY), { "test-stew": { cookTimeMinutes: 95 } }),
    );

    expect(conversion.recipe.prepTimeMinutes).toBe(10);
    expect(conversion.recipe.cookTimeMinutes).toBe(95);
    expect(conversion.recipe.servings).toBeUndefined();
    expect(conversion.estimated).toEqual(["cookTimeMinutes"]);
  });

  it("keeps a value of the file, and gives a warning for the estimate that it does not use", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(BODY), { "test-stew": { prepTimeMinutes: 99, servings: 2 } }),
    );

    expect(conversion.recipe).toMatchObject({ prepTimeMinutes: 10, cookTimeMinutes: 90, servings: 4 });
    expect(conversion.estimated).toEqual([]);
    expect(conversion.warnings).toEqual([
      "estimate not used: the file gives prepTimeMinutes 10",
      "estimate not used: the file gives servings 4",
    ]);
  });

  it("takes a cook time of 0 for a dish that needs no heat", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(PREP_ONLY_BODY), { "test-stew": { cookTimeMinutes: 0 } }),
    );

    expect(conversion.recipe.cookTimeMinutes).toBe(0);
    expect(conversion.estimated).toEqual(["cookTimeMinutes"]);
  });

  it("leaves a value out when the file and the table give none", () => {
    const conversion = converted(convertBasedCookingRecipe(source(NO_FACTS_BODY), {}));

    expect(conversion.recipe.prepTimeMinutes).toBeUndefined();
    expect(conversion.recipe.cookTimeMinutes).toBeUndefined();
    expect(conversion.recipe.servings).toBeUndefined();
    expect(conversion.estimated).toEqual([]);
  });

  it("uses the reviewed table when the caller gives no table", () => {
    const slug = "aljotta";
    const conversion = converted(convertBasedCookingRecipe({ ...source(NO_FACTS_BODY), slug }));

    expect(conversion.recipe).toMatchObject(ESTIMATES_BY_SLUG[slug] ?? {});
    expect(conversion.estimated).toEqual(["prepTimeMinutes", "cookTimeMinutes", "servings"]);
  });
});

describe("ESTIMATES_BY_SLUG", () => {
  const clean = () => converted(convertBasedCookingRecipe(source(BODY), {})).recipe;

  it("gives each recipe at least one value, and only values that the API accepts", () => {
    const entries = Object.entries(ESTIMATES_BY_SLUG);

    expect(entries.length).toBeGreaterThan(0);
    for (const [slug, estimate] of entries) {
      expect(Object.keys(estimate).length, slug).toBeGreaterThan(0);
      const validation = validateRecipeInput({ ...clean(), ...estimate });
      expect(validation.ok ? [] : validation.errors, slug).toEqual([]);
    }
  });

  // A prep time of 0 is the false value that the table replaces. A cook time of 0 is a fact.
  it("gives no prep time of 0", () => {
    for (const [slug, estimate] of Object.entries(ESTIMATES_BY_SLUG)) {
      expect(estimate.prepTimeMinutes ?? 1, slug).toBeGreaterThan(0);
    }
  });

  it("is a review table, so the import reports a key that has no file", () => {
    for (const slug of Object.keys(ESTIMATES_BY_SLUG)) expect(REVIEWED_SLUGS).toContain(slug);
  });
});

describe("corrections", () => {
  const PREP_ONLY_BODY = BODY.replace(/^- (?:🍳|🍽️) .*\n/gmu, "");

  it("replaces a value of the file that a person read as wrong", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(BODY), {}, { "test-stew": { cookTimeMinutes: { from: 90, to: 150 } } }),
    );

    expect(conversion.recipe).toMatchObject({ prepTimeMinutes: 10, cookTimeMinutes: 150, servings: 4 });
    expect(conversion.corrected).toEqual(["cookTimeMinutes"]);
    expect(conversion.estimated).toEqual([]);
    expect(conversion.warnings).toEqual([]);
  });

  it("keeps the value of the file, and gives a warning, when the file gives another value", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(BODY), {}, { "test-stew": { prepTimeMinutes: { from: 5, to: 60 } } }),
    );

    expect(conversion.recipe.prepTimeMinutes).toBe(10);
    expect(conversion.corrected).toEqual([]);
    expect(conversion.warnings).toEqual(["correction not used: the file gives prepTimeMinutes 10, not 5"]);
  });

  it("gives a warning when the file gives no value to correct", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(PREP_ONLY_BODY), {}, { "test-stew": { cookTimeMinutes: { from: 90, to: 150 } } }),
    );

    expect(conversion.recipe.cookTimeMinutes).toBeUndefined();
    expect(conversion.corrected).toEqual([]);
    expect(conversion.warnings).toEqual(["correction not used: the file gives no cookTimeMinutes"]);
  });

  it("corrects one value and takes an estimate for another value", () => {
    const conversion = converted(
      convertBasedCookingRecipe(
        source(PREP_ONLY_BODY),
        { "test-stew": { cookTimeMinutes: 95 } },
        { "test-stew": { prepTimeMinutes: { from: 10, to: 70 } } },
      ),
    );

    expect(conversion.recipe).toMatchObject({ prepTimeMinutes: 70, cookTimeMinutes: 95 });
    expect(conversion.corrected).toEqual(["prepTimeMinutes"]);
    expect(conversion.estimated).toEqual(["cookTimeMinutes"]);
    expect(conversion.warnings).toEqual([]);
  });

  it("corrects a cook time to 0 for a dish that needs no heat", () => {
    const conversion = converted(
      convertBasedCookingRecipe(source(BODY), {}, { "test-stew": { cookTimeMinutes: { from: 90, to: 0 } } }),
    );

    expect(conversion.recipe.cookTimeMinutes).toBe(0);
    expect(conversion.corrected).toEqual(["cookTimeMinutes"]);
  });

  it("corrects nothing when the table has no entry for the file", () => {
    const conversion = converted(convertBasedCookingRecipe(source(BODY), {}, {}));

    expect(conversion.recipe).toMatchObject({ prepTimeMinutes: 10, cookTimeMinutes: 90, servings: 4 });
    expect(conversion.corrected).toEqual([]);
  });

  it("uses the reviewed table when the caller gives no table", () => {
    const slug = "cinnamon-waffles";
    const correction = CORRECTIONS_BY_SLUG[slug]?.cookTimeMinutes;
    const body = BODY.replace("Cook time: 1 hr 30 min", `Cook time: ${correction?.from} min`);
    const conversion = converted(convertBasedCookingRecipe({ ...source(body), slug }));

    expect(correction).toBeDefined();
    expect(conversion.recipe.cookTimeMinutes).toBe(correction?.to);
    expect(conversion.corrected).toEqual(["cookTimeMinutes"]);
  });
});

describe("CORRECTIONS_BY_SLUG", () => {
  const clean = () => converted(convertBasedCookingRecipe(source(BODY), {}, {})).recipe;
  const values = (slug: string, side: "from" | "to") =>
    Object.fromEntries(
      ESTIMATED_FIELDS.flatMap((field) => {
        const correction = CORRECTIONS_BY_SLUG[slug]?.[field];
        return correction === undefined ? [] : [[field, correction[side]]];
      }),
    );

  it("changes each value that it names, from and to a value that the API accepts", () => {
    const slugs = Object.keys(CORRECTIONS_BY_SLUG);

    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      const from = values(slug, "from");
      const to = values(slug, "to");
      expect(Object.keys(to).length, slug).toBeGreaterThan(0);
      for (const field of Object.keys(to)) expect(to[field], `${slug} ${field}`).not.toBe(from[field]);
      for (const side of [from, to]) {
        const validation = validateRecipeInput({ ...clean(), ...side });
        expect(validation.ok ? [] : validation.errors, slug).toEqual([]);
      }
    }
  });

  // A prep time of 0 says that a dish needs no work. No dish is so.
  it("gives no prep time of 0", () => {
    for (const [slug, correction] of Object.entries(CORRECTIONS_BY_SLUG)) {
      expect(correction.prepTimeMinutes?.to ?? 1, slug).toBeGreaterThan(0);
    }
  });

  // An estimate is for a value that the file does not give. A correction is for a value that it gives.
  it("names no value that the estimates table also names", () => {
    for (const [slug, correction] of Object.entries(CORRECTIONS_BY_SLUG)) {
      for (const field of ESTIMATED_FIELDS) {
        if (correction[field] !== undefined) expect(ESTIMATES_BY_SLUG[slug]?.[field], `${slug} ${field}`).toBeUndefined();
      }
    }
  });

  it("is a review table, so the import reports a key that has no file", () => {
    for (const slug of Object.keys(CORRECTIONS_BY_SLUG)) expect(REVIEWED_SLUGS).toContain(slug);
  });
});

describe("findLeaks", () => {
  const clean = () => converted(convertBasedCookingRecipe(source(BODY))).recipe;

  it("finds nothing in a clean recipe", () => {
    expect(findLeaks(clean(), [AUTHOR])).toEqual([]);
  });

  it.each([
    ["an address", "See https://example.com"],
    ["a Markdown link", "See [here](/bread)"],
    ["a donation word", "Monero welcome"],
    ["the author", `By ${AUTHOR.toLowerCase()}`],
  ])("finds %s", (_, text) => {
    const recipe = clean();

    expect(findLeaks({ ...recipe, steps: [...recipe.steps, text] }, [AUTHOR])).toHaveLength(1);
  });
});
