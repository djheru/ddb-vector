import { describe, expect, it } from "vitest";
import {
  applyConversion,
  exactValuesOf,
  findMeasurements,
  formatOunces,
  gramsPerCupOf,
  isClose,
  needsConversion,
  parseConversionAnswer,
} from "../../scripts/units";
import type { ConversionAnswer, ConvertibleRecipe, Measurement } from "../../scripts/units";

const only = (text: string): Measurement => {
  const found = findMeasurements(text);
  expect(found).toHaveLength(1);
  return found[0] as Measurement;
};

const recipeOf = (overrides: Partial<ConvertibleRecipe>): ConvertibleRecipe => ({
  name: "Plain cake",
  description: "A plain cake for the afternoon.",
  ingredients: [{ amount: "2", unit: "pieces", name: "eggs" }],
  steps: ["Mix everything and bake until golden."],
  ...overrides,
});

const NO_CHANGE: ConversionAnswer = { rows: [], edits: [] };

describe("findMeasurements", () => {
  it.each([
    ["500 g flour", "weight", 500],
    ["100gr sugar", "weight", 100],
    ["2,5kg chicken", "weight", 2500],
    ["1/2 kilo flour", "weight", 500],
    ["250 ml milk", "volume", 250],
    ["2.5 dl flour", "volume", 250],
    ["33cl cognac", "volume", 330],
    ["½l capacity", "volume", 500],
    ["1.75 liters", "volume", 1750],
    ["8 cm wide", "length", 8],
    ["4mm thick", "length", 0.4],
  ] as const)("reads the metric amount in '%s'", (text, dimension, base) => {
    const found = only(text);
    expect(found.system).toBe("metric");
    expect(found.dimension).toBe(dimension);
    expect(found.low).toBeCloseTo(base, 6);
    expect(found.high).toBeCloseTo(base, 6);
  });

  it.each([
    ["bake at 180°C", 356],
    ["bake at 190C for 20 minutes", 374],
    ["oven on 180 Celsius", 356],
    ["at 43 degrees C", 109.4],
    ["to 230℃ while these rest", 446],
    ["the oven to 220ºC.", 428],
  ])("reads the Celsius temperature in '%s' as degrees Fahrenheit", (text, fahrenheit) => {
    const found = only(text);
    expect(found.system).toBe("metric");
    expect(found.dimension).toBe("temperature");
    expect(found.low).toBeCloseTo(fahrenheit, 6);
  });

  it.each([
    ["1 1/2 cups", "volume", 354.882],
    ["2 tbsp", "volume", 29.5736],
    ["1/4 tsp", "volume", 1.23223],
    ["1 quart", "volume", 946.353],
    ["7 oz", "weight", 198.4465],
    ["2 lb", "weight", 907.184],
    ["3/4 inch", "length", 1.905],
    ['¼" thick', "length", 0.635],
    ["a 10-inch pan", "length", 25.4],
    ["8 cm (3 in)", "length", 7.62],
  ] as const)("reads the US amount in '%s'", (text, dimension, base) => {
    const found = findMeasurements(text).filter((measurement) => measurement.system === "us");
    expect(found).toHaveLength(1);
    expect(found[0]?.dimension).toBe(dimension);
    expect(found[0]?.low).toBeCloseTo(base, 3);
  });

  it("reads a range as a low and a high value", () => {
    const found = only("cook in 2-3 litres of water");
    expect(found.low).toBeCloseTo(2000, 6);
    expect(found.high).toBeCloseTo(3000, 6);
  });

  it("reads a temperature range that repeats the degree sign", () => {
    const found = findMeasurements("a warm place, 80°-85°F (25°-30°C) till double");
    expect(found.map((measurement) => [measurement.system, measurement.low, measurement.high])).toEqual([
      ["us", 80, 85],
      ["metric", 77, 86],
    ]);
  });

  it("joins a compound US amount into one measurement", () => {
    expect(only("1 lb 2 oz").low).toBeCloseTo(453.592 + 2 * 28.3495, 3);
    expect(only("3/4 cup plus 2 tbsp").low).toBeCloseTo(0.75 * 236.588 + 2 * 14.7868, 3);
  });

  it("gives the place of each measurement in the text", () => {
    const text = "Bake at 200°C (400°F) for 10 minutes.";
    const found = findMeasurements(text);
    expect(found.map((measurement) => text.slice(measurement.start, measurement.end))).toEqual(["200°C", "400°F"]);
  });

  it("does not read a word that starts with a unit letter as a unit", () => {
    expect(findMeasurements("2 large eggs, 3 green onions, 4 cloves, 5 minutes, 2 in the pan")).toEqual([]);
  });

  it("does not read a small number before a capital C as a temperature", () => {
    // "2 C" is two cups in some American recipes.
    expect(findMeasurements("2 C flour")).toEqual([]);
  });

  it("reads an oven temperature with a small letter: 220c, 400f", () => {
    expect(findMeasurements("Preheat oven to 220c (fan).").map((measurement) => [measurement.system, measurement.dimension, measurement.low])).toEqual([
      ["metric", "temperature", 428],
    ]);
    expect(findMeasurements("Bake at 400f for 10 minutes.").map((measurement) => [measurement.system, measurement.low])).toEqual([["us", 400]]);
  });

  it("does not read a small c after a number under 100 as a temperature", () => {
    // "2 c flour" is two cups, and so is "40 c water" for a crowd.
    expect(findMeasurements("Add 2 c flour, 1 c. sugar, and 40 c water.")).toEqual([]);
  });

  it("does not read the degrees of a turn as a temperature", () => {
    expect(findMeasurements("Rotate 90 degrees, press out, and repeat.")).toEqual([]);
  });

  it.each([
    ["a 20x30cm pan", [20, 30]],
    ["a 20 x 30 cm tin", [20, 30]],
    ["cut in 1x1cm squares", [1, 1]],
    ["a 10×20×5 cm block", [10, 20, 5]],
  ])("reads every number of a metric size: %s", (text, centimetres) => {
    const found = findMeasurements(text);
    expect(found.map((measurement) => [measurement.system, measurement.dimension, measurement.low])).toEqual(
      centimetres.map((value) => ["metric", "length", value]),
    );
  });

  it("reads every number of a size in inches", () => {
    const found = findMeasurements("cut in 1/2x1/2 inch squares");
    expect(found.map((measurement) => [measurement.system, measurement.text])).toEqual([
      ["us", "1/2"],
      ["us", "1/2 inch"],
    ]);
  });

  it("reads the word in as inches when it stands right after the number", () => {
    const found = findMeasurements("enough for a 25x35cm/10x14in sheet");
    expect(found.map((measurement) => [measurement.system, measurement.text])).toEqual([
      ["metric", "25"],
      ["metric", "35cm"],
      ["us", "10"],
      ["us", "14in"],
    ]);
  });

  it("reads the weight of a pack and not the number of packs", () => {
    const found = findMeasurements("2x400g cans of tomatoes");
    expect(found.map((measurement) => [measurement.dimension, measurement.low])).toEqual([["weight", 400]]);
  });
});

describe("isClose", () => {
  it.each([
    ["volume", 250, 236.588, true], // 250 ml as 1 cup
    ["volume", 200, 236.588, false], // 200 ml is not 1 cup
    ["weight", 150, 148.83, true], // 150 g as 5 1/4 oz
    ["weight", 500, 453.592, false], // 500 g is not 1 lb
    ["weight", 20, 21.26, true], // 20 g as 3/4 oz: a small amount has room of 1/8 oz
    ["length", 2, 1.905, true], // 2 cm as 3/4 inch
    ["length", 1, 1.27, true], // 1 cm as 1/2 inch: room of 1/8 inch
    ["length", 25, 20.32, false], // 25 cm is not 8 inches
    ["temperature", 356, 350, true], // 180°C as 350°F: an oven setting
    ["temperature", 338, 350, true], // 170°C as 350°F
    ["temperature", 356, 325, false],
    ["temperature", 140, 140, true], // 60°C in the meat
    ["temperature", 165.2, 165, true],
    ["temperature", 140, 150, false], // a low temperature must be exact
  ] as const)("%s: expected %d, answer %d, close %s", (dimension, expected, actual, close) => {
    expect(isClose(dimension, expected, actual)).toBe(close);
  });
});

describe("formatOunces", () => {
  it.each([
    [150, "5 1/4 oz"],
    [100, "3 1/2 oz"],
    [250, "8 3/4 oz"],
    [30, "1 oz"],
    [454, "1 lb"],
    [500, "1 lb 2 oz"],
    [1000, "2 lb 3 oz"],
  ])("writes %d g as %s", (grams, text) => {
    expect(formatOunces(grams)).toBe(text);
  });
});

describe("gramsPerCupOf", () => {
  it.each([
    ["all-purpose flour", 125],
    ["sugar", 200],
    ["brown sugar", 215],
    ["icing sugar", 120],
    ["Unsalted butter", 227],
    ["long-grain rice", 190],
    ["table salt", 290],
    ["dry instant yeast", 150],
    ["honey", 340],
    ["plain yogurt", 240],
    ["toor dal", 195],
    ["chana dhal", 195],
  ])("knows the weight of a cup of %s", (name, grams) => {
    expect(gramsPerCupOf(name)).toBe(grams);
  });

  it.each([
    "milk chocolate",
    "ground beef",
    "ripe tomatoes",
    "sharp cheddar",
    "bean sprouts",
    "brewer's yeast (dough)",
    "buttered cookies (shortcake)",
    "rice cakes",
    "citric acid (contained in 130ml of lemon juice)",
    "tuna in olive oil",
  ])(
    "has no cup weight for %s",
    (name) => {
      expect(gramsPerCupOf(name)).toBeUndefined();
    },
  );

  it("does not take buttermilk for butter, or butter for salt", () => {
    expect(gramsPerCupOf("buttermilk")).toBe(240);
    expect(gramsPerCupOf("salted butter")).toBe(227);
  });
});

describe("exactValuesOf", () => {
  it("gives ounces and pounds for a weight", () => {
    expect(exactValuesOf(only("500 g"))).toBe("500 g = 17.64 oz = 1.10 lb");
  });

  it("gives the cups of an ingredient with a known cup weight", () => {
    expect(exactValuesOf(only("500 g"), "flour")).toBe("500 g = 17.64 oz = 1.10 lb; at 125 g per cup = 4.00 cups");
  });

  it("gives spoons for a small weight with a known cup weight", () => {
    expect(exactValuesOf(only("7 g"), "instant yeast")).toBe("7 g = 0.25 oz; at 150 g per cup = 2.24 tsp");
  });

  it("gives the Fahrenheit value of a temperature", () => {
    expect(exactValuesOf(only("180°C"))).toBe("180°C = 356°F");
  });

  it("gives cups for a volume and inches for a length", () => {
    expect(exactValuesOf(only("250 ml"))).toBe("250 ml = 1.06 cups = 8.45 fl oz");
    expect(exactValuesOf(only("10 ml"))).toBe("10 ml = 2.03 tsp");
    expect(exactValuesOf(only("2 cm"))).toBe("2 cm = 0.79 inch");
  });
});

describe("needsConversion", () => {
  it("is false for a recipe with US amounts only", () => {
    expect(needsConversion(recipeOf({ steps: ["Bake at 350°F for 20 minutes."] }))).toBe(false);
  });

  it("is true for a metric ingredient row", () => {
    expect(needsConversion(recipeOf({ ingredients: [{ amount: "500", unit: "g", name: "flour" }] }))).toBe(true);
  });

  it("is true for a metric amount in a step, a name, or the description", () => {
    expect(needsConversion(recipeOf({ steps: ["Bake at 180°C."] }))).toBe(true);
    expect(needsConversion(recipeOf({ ingredients: [{ amount: "1", unit: "can", name: "tomatoes (400 g)" }] }))).toBe(true);
    expect(needsConversion(recipeOf({ description: "Each serving is 100 g of pasta." }))).toBe(true);
  });
});

describe("parseConversionAnswer", () => {
  it("reads rows and edits", () => {
    expect(
      parseConversionAnswer({
        rows: [{ index: 1, amount: "4", unit: "cups" }],
        edits: [{ line: "S1", find: "180°C", replace: "350°F" }],
      }),
    ).toEqual({ rows: [{ index: 1, amount: "4", unit: "cups" }], edits: [{ line: "S1", find: "180°C", replace: "350°F" }] });
  });

  it("refuses a wrong shape", () => {
    expect(parseConversionAnswer({ rows: "[]", edits: [] })).toBeUndefined();
    expect(parseConversionAnswer({ rows: [{ index: "1", amount: "4", unit: "cups" }], edits: [] })).toBeUndefined();
    expect(parseConversionAnswer({ rows: [], edits: [{ line: "X1", find: "a", replace: "b" }] })).toBeUndefined();
  });
});

describe("applyConversion", () => {
  it("leaves a recipe with no metric amount as it is", () => {
    const recipe = recipeOf({});
    const conversion = applyConversion(recipe, NO_CHANGE);
    expect(conversion.recipe).toEqual(recipe);
    expect(conversion.findings).toEqual([]);
    expect(conversion.changes).toEqual([]);
  });

  it("writes a weight that stays a weight", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "200", unit: "g", name: "sharp cheddar" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "7", unit: "oz" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "7", unit: "oz", name: "sharp cheddar" }]);
    expect(conversion.changes).toEqual(["I1: 200 g sharp cheddar -> 7 oz sharp cheddar"]);
  });

  it("adds the weight in ounces after the name when a weight becomes cups", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "500", unit: "g", name: "flour" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "4", unit: "cups" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "4", unit: "cups", name: "flour (1 lb 2 oz)" }]);
  });

  it("adds no weight after the name for a spoon amount under one ounce", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "5", unit: "g", name: "table salt" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "1", unit: "tsp" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1", unit: "tsp", name: "table salt" }]);
  });

  it("finds a weight that does not match the new weight", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "500", unit: "g", name: "ground beef" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "1", unit: "lb" }], edits: [] });
    expect(conversion.findings).toHaveLength(1);
    expect(conversion.findings[0]).toContain("I1");
    expect(conversion.findings[0]).toContain("17.64 oz");
  });

  it("finds cups that do not match the cup weight of the ingredient", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "500", unit: "g", name: "flour" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "2", unit: "cups" }], edits: [] });
    expect(conversion.findings).toHaveLength(1);
    expect(conversion.findings[0]).toContain("4.00 cups");
  });

  it("finds a weight that became a volume for an ingredient with no cup weight on file", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "10", unit: "g", name: "dill" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "2", unit: "tbsp" }], edits: [] });
    expect(conversion.findings).toHaveLength(1);
    expect(conversion.findings[0]).toContain("no cup weight");
  });

  it("finds a metric row that the answer did not change", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "500", unit: "g", name: "flour" }] });
    const conversion = applyConversion(recipe, NO_CHANGE);
    expect(conversion.findings).toEqual(['I1: a metric amount is left: "500 g"']);
  });

  it("finds a row change that also changes a word", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "2", unit: "large cans (400 g)", name: "tomatoes" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "2", unit: "small cans (14 oz)" }], edits: [] });
    expect(conversion.findings.some((finding) => finding.includes("words"))).toBe(true);
  });

  it("finds a row number that the recipe does not have", () => {
    const conversion = applyConversion(recipeOf({}), { rows: [{ index: 5, amount: "1", unit: "cup" }], edits: [] });
    expect(conversion.findings).toEqual(["I5: the recipe has no such ingredient row"]);
  });

  it("replaces a temperature in a step", () => {
    const recipe = recipeOf({ steps: ["Heat the oven to 180°C and bake for 20 minutes."] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "180°C", replace: "350°F" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.steps).toEqual(["Heat the oven to 350°F and bake for 20 minutes."]);
    expect(conversion.changes).toEqual(['S1: "180°C" -> "350°F"']);
  });

  it("removes the metric half of an amount that the author gave in both units", () => {
    const recipe = recipeOf({ steps: ["Heat the oven to 200°C (400°F).", "Bake at 350°F / 175°C for 20 minutes."] });
    const conversion = applyConversion(recipe, {
      rows: [],
      edits: [
        { line: "S1", find: "200°C (400°F)", replace: "400°F" },
        { line: "S2", find: " / 175°C", replace: "" },
      ],
    });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.steps).toEqual(["Heat the oven to 400°F.", "Bake at 350°F for 20 minutes."]);
  });

  it("finds a wrong temperature", () => {
    const recipe = recipeOf({ steps: ["Heat the oven to 180°C."] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "180°C", replace: "300°F" }] });
    expect(conversion.findings).toHaveLength(1);
    expect(conversion.findings[0]).toContain("356°F");
  });

  it("finds an edit that changes a word", () => {
    const recipe = recipeOf({ steps: ["Simmer in 1 l water until soft."] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "1 l water", replace: "1 quart stock" }] });
    expect(conversion.findings.some((finding) => finding.includes("words"))).toBe(true);
  });

  it("finds an edit whose text is not in the line, or is there two times", () => {
    const recipe = recipeOf({ steps: ["Add 100 g now and 100 g later."] });
    const twice = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "100 g", replace: "3 1/2 oz" }] });
    expect(twice.findings.some((finding) => finding.includes("2 times"))).toBe(true);
    const absent = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "200 g", replace: "7 oz" }] });
    expect(absent.findings.some((finding) => finding.includes("not in the line"))).toBe(true);
  });

  it("finds a metric amount that is left in a step", () => {
    const recipe = recipeOf({ steps: ["Roll it 4mm thick and bake at 180°C."] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "180°C", replace: "350°F" }] });
    expect(conversion.findings).toEqual(['S1: a metric amount is left: "4mm"']);
  });

  it("finds a US amount that an edit removes with nothing equal left in the line", () => {
    const recipe = recipeOf({ steps: ["Bake at 180°C until the middle reads 200°F."] });
    const conversion = applyConversion(recipe, {
      rows: [],
      edits: [{ line: "S1", find: "180°C until the middle reads 200°F", replace: "350°F until the middle reads" }],
    });
    expect(conversion.findings.length).toBeGreaterThan(0);
  });

  it("moves the cups of the author from the name to the row and keeps the weight", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "260", unit: "g", name: "wheat flour (2⅛ cups)" }] });
    const conversion = applyConversion(recipe, {
      rows: [{ index: 1, amount: "2 1/8", unit: "cups" }],
      edits: [{ line: "N1", find: " (2⅛ cups)", replace: "" }],
    });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "2 1/8", unit: "cups", name: "wheat flour (9 1/4 oz)" }]);
  });

  it("does not add the weight a second time when the name gives it in ounces", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "100", unit: "g", name: "butter (3.5 oz)" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "7", unit: "tbsp" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "7", unit: "tbsp", name: "butter (3.5 oz)" }]);
  });

  it("converts a metric amount inside an ingredient name", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1", unit: "can", name: "chopped tomatoes (400 g)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: "400 g", replace: "14 oz" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1", unit: "can", name: "chopped tomatoes (14 oz)" }]);
  });

  it("converts the description", () => {
    const recipe = recipeOf({ description: "The amounts are for servings of 100 g pasta each." });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "D", find: "100 g", replace: "3 1/2 oz" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.description).toBe("The amounts are for servings of 3 1/2 oz pasta each.");
  });

  it("accepts a weight in a step as a volume when the edit names an ingredient with a cup weight", () => {
    const recipe = recipeOf({ steps: ["Add 30g of coconut and stir."] });
    const right = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "30g of coconut", replace: "1/3 cup of coconut" }] });
    expect(right.findings).toEqual([]);
    const wrong = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "30g of coconut", replace: "2 tbsp of coconut" }] });
    expect(wrong.findings).toHaveLength(1);
    expect(wrong.findings[0]).toContain("0.35 cups");
  });

  it("accepts the volume that the author wrote next to a weight", () => {
    const recipe = recipeOf({ steps: ["Add 130g (2/3 cup) sugar and stir until dissolved."] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "130g (2/3 cup)", replace: "2/3 cup" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.steps).toEqual(["Add 2/3 cup sugar and stir until dissolved."]);
  });

  it("finds a weight that goes away next to an amount of another ingredient", () => {
    const recipe = recipeOf({ steps: ["Mix 100 g butter and 2 cups flour."] });
    const conversion = applyConversion(recipe, {
      rows: [],
      edits: [{ line: "S1", find: "100 g butter and 2 cups flour", replace: "butter and 2 cups flour" }],
    });
    expect(conversion.findings.length).toBeGreaterThan(0);
  });

  it("finds two values of the author that do not agree, when the edit keeps one of them", () => {
    const recipe = recipeOf({ steps: ["Bake at 302°F/105°C for 35 minutes."] });
    const keepsUs = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "302°F/105°C", replace: "302°F" }] });
    expect(keepsUs.findings.length).toBeGreaterThan(0);
    const keepsMetric = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "302°F/105°C", replace: "221°F" }] });
    expect(keepsMetric.findings.length).toBeGreaterThan(0);
  });

  it("removes a small weight from a name when the row gives the same amount in spoons", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1", unit: "tbsp", name: "unsalted butter (~14 grams)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: " (~14 grams)", replace: "" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1", unit: "tbsp", name: "unsalted butter" }]);
  });

  it("finds cups that are more than 8 percent from the weight", () => {
    const butter = recipeOf({ ingredients: [{ amount: "250", unit: "g", name: "butter" }] });
    expect(applyConversion(butter, { rows: [{ index: 1, amount: "1", unit: "cup" }], edits: [] }).findings).toHaveLength(1);
    expect(applyConversion(butter, { rows: [{ index: 1, amount: "1 cup plus 2", unit: "tbsp" }], edits: [] }).findings).toEqual([]);
    const cream = recipeOf({ ingredients: [{ amount: "200", unit: "g", name: "table cream" }] });
    expect(applyConversion(cream, { rows: [{ index: 1, amount: "3/4", unit: "cup" }], edits: [] }).findings).toHaveLength(1);
  });

  it("accepts the cups that the author wrote in the name, with more room", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "100", unit: "g", name: "butter (½ cups)" }] });
    const conversion = applyConversion(recipe, {
      rows: [{ index: 1, amount: "1/2", unit: "cup" }],
      edits: [{ line: "N1", find: " (½ cups)", replace: "" }],
    });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1/2", unit: "cup", name: "butter (3 1/2 oz)" }]);
  });

  it("does not count a row or an edit that changes nothing", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "3", unit: "tbsp", name: "flour" }], steps: ["Bake at 350°F."] });
    const conversion = applyConversion(recipe, {
      rows: [{ index: 1, amount: "3", unit: "tbsp" }],
      edits: [{ line: "S1", find: "350°F", replace: "350°F" }],
    });
    expect(conversion.findings).toEqual([]);
    expect(conversion.changes).toEqual([]);
    expect(conversion.recipe).toEqual(recipe);
  });

  it("finds a metric word that stands with no number in front of it", () => {
    const recipe = recipeOf({ steps: ["Add 1 more liter/4 cups if the bread took up a lot of water."] });
    const conversion = applyConversion(recipe, NO_CHANGE);
    expect(conversion.findings).toEqual(['S1: a metric word is left: "liter"']);
    expect(needsConversion(recipe)).toBe(true);
  });

  it("does not take gram flour for a metric word", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1", unit: "cup", name: "gram flour" }] });
    expect(applyConversion(recipe, NO_CHANGE).findings).toEqual([]);
    expect(needsConversion(recipe)).toBe(false);
  });

  it("finds a decimal number in a new amount", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "4", unit: "cups", name: "all-purpose flour (1/2 kilo)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: "1/2 kilo", replace: "1.1 lb" }] });
    expect(conversion.findings).toEqual(['N1: write a fraction and no decimal number: "1.1 lb"']);
  });

  it("writes cups for more than one cup and cup for one or less", () => {
    const recipe = recipeOf({
      ingredients: [
        { amount: "200", unit: "g", name: "flour" },
        { amount: "100", unit: "g", name: "sugar" },
      ],
    });
    const conversion = applyConversion(recipe, {
      rows: [
        { index: 1, amount: "1 2/3", unit: "cup" },
        { index: 2, amount: "1/2", unit: "cups" },
      ],
      edits: [],
    });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients.map((ingredient) => ingredient.unit)).toEqual(["cups", "cup"]);
  });

  it("finds a fraction that no kitchen measure has", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "4", unit: "cups", name: "all-purpose flour (1/2 kilo)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: "1/2 kilo", replace: "1 1/10 lb" }] });
    expect(conversion.findings).toEqual(['N1: write halves, thirds, quarters, or eighths: "1 1/10 lb"']);
  });

  it("finds an edit that leaves the same amount two times side by side", () => {
    const recipe = recipeOf({ steps: ["Melt the butter in a 12-inch (~30 centimeter) pan."] });
    const twice = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "(~30 centimeter)", replace: "(~12-inch)" }] });
    expect(twice.findings).toEqual(['S1: the line now gives the same amount two times: "12-inch", "12-inch"; remove the second one']);
    const once = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: " (~30 centimeter)", replace: "" }] });
    expect(once.findings).toEqual([]);
    expect(once.recipe.steps).toEqual(["Melt the butter in a 12-inch pan."]);
  });

  it("finds an amount, a unit, or a name that is too long for the API", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "650", unit: "g", name: "flour" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "5 cups plus 3 tbsp plus 1/2", unit: "tsp" }], edits: [] });
    expect(conversion.findings).toContain('I1: the amount "5 cups plus 3 tbsp plus 1/2" is longer than 20 characters');
  });

  it("leaves the weight out when the name has no room for it", () => {
    const name = `butter, ${"very ".repeat(17)}soft`;
    const recipe = recipeOf({ ingredients: [{ amount: "250", unit: "g", name }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "1 cup plus 2", unit: "tbsp" }], edits: [] });
    expect(conversion.recipe.ingredients[0]?.name).toBe(name);
    expect(conversion.findings).toEqual([`N1: the name has no room for the weight "(8 3/4 oz)"`]);
  });

  it("keeps a word such as about next to the amount", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "~150", unit: "g", name: "sugar" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "about 3/4", unit: "cup" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "about 3/4", unit: "cup", name: "sugar (5 1/4 oz)" }]);
  });

  it("reads a fraction sign and the same fraction in digits as the same words", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "4", unit: "tbsp", name: "unsalted butter (½ stick / 57g)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: "½ stick / 57g", replace: "1/2 stick" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients[0]?.name).toBe("unsalted butter (1/2 stick)");
  });

  it("moves a unit that the answer wrote in the amount to the unit", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "450", unit: "g", name: "elbow macaroni" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "1 lb", unit: "oz" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1", unit: "lb", name: "elbow macaroni" }]);
  });

  it.each([
    ["2 cup plus 2", "2 cups plus 2"],
    ["1 cups plus 2", "1 cup plus 2"],
    ["2 1/4 cup plus 1", "2 1/4 cups plus 1"],
  ])("writes the cups inside a compound amount by its number: %s", (written, expected) => {
    const recipe = recipeOf({ ingredients: [{ amount: "100", unit: "ml", name: "water" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: written, unit: "tbsp" }], edits: [] });
    expect(conversion.recipe.ingredients[0]?.amount).toBe(expected);
  });

  it("moves a unit to its place when the answer left the unit empty", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1", unit: "l", name: "milk" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "1 quart", unit: "" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1", unit: "quart", name: "milk" }]);
  });

  it("lets an edit remove the cups of the author from a name when the row gives that amount now", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "100", unit: "g", name: "butter (½ cups)" }] });
    const conversion = applyConversion(recipe, {
      rows: [{ index: 1, amount: "7", unit: "tbsp" }],
      edits: [{ line: "N1", find: "butter (½ cups)", replace: "butter" }],
    });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "7", unit: "tbsp", name: "butter (3 1/2 oz)" }]);
  });

  it("finds an edit that removes a US amount from a name when the row does not give that amount", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "100", unit: "g", name: "butter (2 cups)" }] });
    const conversion = applyConversion(recipe, {
      rows: [{ index: 1, amount: "7", unit: "tbsp" }],
      edits: [{ line: "N1", find: "butter (2 cups)", replace: "butter" }],
    });
    expect(conversion.findings).toEqual(['N1: the edit removes the US amount "2 cups" and leaves no equal amount']);
  });

  it("removes a bracket in the name that repeats the new amount of the row", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "50", unit: "g", name: "dark chocolate (1¾ oz)" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "1 3/4", unit: "oz" }], edits: [] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1 3/4", unit: "oz", name: "dark chocolate" }]);
    expect(conversion.changes).toEqual(["I1: 50 g dark chocolate (1¾ oz) -> 1 3/4 oz dark chocolate"]);
  });

  it("removes a bracket that an edit turned into a repeat of a row in US units", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1 1/4", unit: "lbs", name: "tomatoes (600 grams)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: "600 grams", replace: "1 1/4 lbs" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1 1/4", unit: "lbs", name: "tomatoes" }]);
    expect(conversion.changes).toEqual(['N1: "600 grams" -> "1 1/4 lbs"', 'N1: "(1 1/4 lbs)" removed, the row gives this amount']);
  });

  it("keeps a bracket of the author that repeated the row before the edit", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1", unit: "lb", name: "tomatoes (1 lb), about 450g" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: ", about 450g", replace: "" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients[0]?.name).toBe("tomatoes (1 lb)");
  });

  it("finds a name that repeats the new amount of the row among other words", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "400", unit: "g", name: "tomatoes (one 14 oz can)" }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount: "14", unit: "oz" }], edits: [] });
    expect(conversion.findings).toEqual(['N1: the name repeats the amount of the row: "14 oz"; remove it']);
  });

  it("lets an edit remove the metric amount of a name when the row of the author is in US units", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1", unit: "pound", name: "spaghetti (500g)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: " (500g)", replace: "" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.ingredients).toEqual([{ amount: "1", unit: "pound", name: "spaghetti" }]);
  });

  it("lets an edit remove a metric weight from a name when the row of the author is a volume with no cup weight on file", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1/2", unit: "cup", name: "frozen peas (70g)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: " (70g)", replace: "" }] });
    expect(conversion.findings).toEqual([]);
  });

  it("finds a metric amount in a name that is far from the row of the author", () => {
    const recipe = recipeOf({ ingredients: [{ amount: "1 1/5", unit: "cups", name: "water (355mL)" }] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "N1", find: " (355mL)", replace: "" }] });
    expect(conversion.findings).toHaveLength(1);
    expect(conversion.findings[0]).toContain("N1: 355mL = 1.50 cups");
  });

  it.each([
    ["140", "flour", "1 1/8", "cups", 'I1: write cups in halves, thirds, or quarters, and tablespoons for a smaller step: "1 1/8 cups"'],
    ["75", "butter", "5 1/3", "tbsp", 'I1: write tablespoons in whole numbers or halves, and teaspoons for a smaller step: "5 1/3 tbsp"'],
    ["2", "table salt", "1/3", "tsp", 'I1: write teaspoons in halves, quarters, or eighths: "1/3 tsp"'],
    ["200", "brown sugar", "7/8 cup plus 2", "tbsp", 'I1: write cups in halves, thirds, or quarters, and tablespoons for a smaller step: "7/8 cup plus 2 tbsp"'],
  ])("finds a fraction that the measure does not have: %s g %s as %s %s", (grams, name, amount, unit, finding) => {
    const recipe = recipeOf({ ingredients: [{ amount: grams, unit: "g", name }] });
    const conversion = applyConversion(recipe, { rows: [{ index: 1, amount, unit }], edits: [] });
    expect(conversion.findings).toEqual([finding]);
  });

  it.each([
    ["190", "flour", "1 1/2", "cups"],
    ["165", "flour", "1 1/3", "cups"],
    ["50", "butter", "3 1/2", "tbsp"],
    ["7", "instant yeast", "2 1/4", "tsp"],
    ["1", "table salt", "1/8", "tsp"],
  ])("accepts a fraction that the measure has: %s g %s as %s %s", (grams, name, amount, unit) => {
    const recipe = recipeOf({ ingredients: [{ amount: grams, unit: "g", name }] });
    expect(applyConversion(recipe, { rows: [{ index: 1, amount, unit }], edits: [] }).findings).toEqual([]);
  });

  it("finds a metric size that is left with an x between its numbers", () => {
    const recipe = recipeOf({ steps: ["Let it set, then cut in 1x1cm squares."] });
    expect(applyConversion(recipe, NO_CHANGE).findings).toEqual(['S1: a metric amount is left: "1", "1cm"']);
  });

  it("replaces a size with an x between its numbers", () => {
    const recipe = recipeOf({ steps: ["Line a 20x30cm pan with paper."] });
    const conversion = applyConversion(recipe, { rows: [], edits: [{ line: "S1", find: "20x30cm", replace: "8x12-inch" }] });
    expect(conversion.findings).toEqual([]);
    expect(conversion.recipe.steps).toEqual(["Line a 8x12-inch pan with paper."]);
  });
});
