/**
 * What the model is told for the conversion of a recipe from metric units to
 * United States customary units. `scripts/units.ts` checks the answer.
 *
 * A change to `CONVERSION_SYSTEM` or `CONVERSION_TOOL` makes the run call the
 * model again for every recipe: each answer is kept with a hash of its request.
 */
import type { ToolDefinition } from "./curation-model";
import { cupWeightLines, exactValuesOf, findMeasurements, rowTextOf } from "./units";
import type { ConversionAnswer, ConvertibleRecipe, Measurement } from "./units";

export const CONVERSION_TOOL: ToolDefinition = {
  name: "convert_units",
  description: "Sends the changes that convert the metric measurements of the recipe to United States customary units.",
  inputSchema: {
    type: "object",
    properties: {
      rows: {
        type: "array",
        description: "One entry for each ingredient row whose amount or unit changes.",
        items: {
          type: "object",
          properties: {
            index: { type: "integer", description: "The number of the ingredient row: 1 for I1." },
            amount: { type: "string", description: "The new amount, at most 20 characters." },
            unit: { type: "string", description: "The new unit, at most 30 characters." },
          },
          required: ["index", "amount", "unit"],
        },
      },
      edits: {
        type: "array",
        description: "One entry for each change inside a text.",
        items: {
          type: "object",
          properties: {
            line: { type: "string", description: "N<n> for the name of ingredient n, S<n> for step n, D for the description." },
            find: { type: "string", description: "The exact characters to replace, copied from the line. They occur one time in the line." },
            replace: { type: "string", description: "The new characters. Empty to remove the characters." },
          },
          required: ["line", "find", "replace"],
        },
      },
    },
    required: ["rows", "edits"],
  },
};

export const CONVERSION_SYSTEM = `You convert the measurements of one recipe from metric units to United States customary units, for a home cook in the United States. You change measurements and nothing else: no other word, no order, no amount of food, no method.

# What you get

The recipe comes as lines.
- \`D\` is the description.
- \`I<n>\` is ingredient row n: an amount, a unit, and a name.
- \`S<n>\` is step n.

After the lines, "Exact values" gives the exact conversion of each metric measurement that a program found. Use these numbers and do not compute them again. The program can miss a measurement, and it can read one wrongly: convert every metric measurement that you see in the lines.

# What you send

Call the tool \`convert_units\`.
- \`rows\`: one entry for each ingredient row whose amount or unit changes: \`index\`, the new \`amount\`, the new \`unit\`.
- \`edits\`: one entry for each change inside a text. \`line\` is \`N<n>\` (the name of ingredient n), \`S<n>\`, or \`D\`. \`find\` is the exact characters to replace, copied from the line. \`replace\` is the new characters.
- \`find\` must be in the line exactly one time. When the same characters are there two times, add a neighbour word to \`find\` and repeat that word in \`replace\`.
- Keep \`find\` short: the measurement, and the brackets or the slash that go away with it. A word that is in \`find\` is also in \`replace\`, and \`replace\` holds no new word.
- Send two empty lists when the recipe holds no metric measurement.

A program makes your changes and checks each number with arithmetic. It refuses a change that alters a word, and a number that is not equal to the original.

# Units and amounts

- Write these units: tsp, tbsp, cup (cups above 1), fl oz, quart (quarts above 1), oz, lb, inch (inches above 1), °F.
- Write an amount as a whole number or a fraction: 1/2, 1 1/2, 2/3. Write no decimal number and no ½ character: "1 lb 2 oz", not "1.1 lb"; "3 1/2 oz", not "3.5 oz". A fraction is in halves, thirds, quarters, or eighths.
- A range stays a range: 2-3.
- Keep a word or a sign that stands with the amount: "about", "~".

# Liquids and other volumes (ml, cl, dl, l)

- Under 15 ml write tsp. From 15 ml to 59 ml write tbsp. From 60 ml write cups.
- 125 ml is 1/2 cup. 250 ml is 1 cup. 500 ml is 2 cups. 1 l is 4 1/4 cups. For water to boil or to cover, quarts are right: 1 l is 1 quart, 2 l is 2 quarts.
- Stay within 5 percent of the exact value. When no single measure is within 5 percent, join two measures: "3/4 cup plus 2 tbsp". In an ingredient row that is amount "3/4 cup plus 2" and unit "tbsp". An amount has room for 20 characters.
- The size of a bottle, a can, a jar, or a pot is not a liquid to measure in cups. Write fl oz or quarts: a 33 cl bottle is an 11 fl oz bottle, a 5 litre pot is a 5-quart pot.
- Write fl oz for such a size only. An ingredient that the cook measures (milk, water, yogurt, oil) is in cups or spoons: 100 ml is 7 tbsp, not 3 1/2 fl oz.

# Weights (g, kg)

1. A weight becomes a volume (cups, tbsp, tsp) only for an ingredient that American recipes measure by volume and that the table below holds: flour and starch, sugar, honey and syrup, butter and other fat, oil, rice and small grains, lentils, oats, cocoa, breadcrumbs, grated cheese, chopped nuts, salt, dry yeast, baking powder, baking soda, gelatin, ground spices, and a liquid or a soft dairy food that the recipe weighs (milk, cream, yogurt, ricotta). Use the grams per cup of the table. 1 cup is 16 tbsp or 48 tsp. Under 1/4 cup write tbsp or tsp.
   For such a row send only the new amount and unit. The program writes the exact weight in ounces after the name. Do not write that weight.
2. Every other ingredient stays a weight: meat, fish, vegetables, fruit, pasta, cheese in a piece, chocolate, whole nuts, fresh yeast, the weight of a can or a pack. Under 1 lb write oz in quarter steps (200 g is 7 oz, 150 g is 5 1/4 oz). From 1 lb write lb in quarter steps when that is within 5 percent (450 g is 1 lb, 1 kg is 2 1/4 lb), or lb and oz (500 g is amount "1 lb 2" and unit "oz").
3. A weight under 1 oz of an ingredient that the table does not hold (fresh herbs, a little cheese): write oz as 1/4, 1/3, 1/2, 2/3, or 3/4.
4. The cups must be within 5 percent of the weight. 250 g of butter is "1 cup plus 2 tbsp", not "1 cup". 200 g of cream is "3/4 cup plus 2 tbsp", not "3/4 cup".
5. A weight in a step or in the description stays a weight (oz, lb). The one exception: the ingredient list gives that ingredient by volume. Then write the volume, and put the name of the ingredient into \`find\` and \`replace\`: "30g of coconut" becomes "1/3 cup of coconut".

The table. The first line that fits the ingredient counts.
${cupWeightLines().join("\n")}

An "Exact values" line gives the cups of a row when the name fits a line of the table. That is a guess from the words of the name. When the guess is wrong for the ingredient, keep the weight.

# Temperatures

- An oven, a grill, or frying oil: the nearest 25 °F. 160 °C is 325 °F, 170 °C is 350 °F, 180 °C is 350 °F, 190 °C is 375 °F, 200 °C is 400 °F, 220 °C is 425 °F, 230 °C is 450 °F, 250 °C is 475 °F.
- A temperature that a thermometer reads (meat, sugar, milk, water, dough): the nearest 5 °F that is within 3 °F. 60 °C is 140 °F, 74 °C is 165 °F.
- A temperature with no scale: leave it.

# Lengths (cm, mm)

Write inches as fractions: 1/8, 1/4, 1/2, 3/4, then whole and half inches. 5 mm is 1/4 inch, 1 cm is 1/2 inch, 2 cm is 3/4 inch. A 25 cm pan is a 10-inch pan.

# When the author gives both units

- A text with both ("200°C (400°F)", "350°F / 175°C", "250 g/9 oz", "1 inch (2.5 cm)"): keep the US value of the author, and remove the metric value with its brackets or its slash. Do not write the US value a second time: "12-inch (~30 centimeter) pan" becomes "12-inch pan".
- When the two values of the author do not agree (more than 5 percent apart, or more than 15 °F), do not choose between them: leave that text as it is. A person decides.
- A metric row whose name gives the US amount (amount "260", unit "g", name "wheat flour (2⅛ cups)"): put the US amount of the author into the row, and remove it from the name with an edit.
- A row that is in US units or in pieces stays as it is, whatever its name says. Change the name only:
  - The name repeats the row in a metric unit of the same kind (row "3 tbsp", name "olive oil (~44 milliliters)"; row "5 cups", name "water (1.2L)"): remove the metric amount and its brackets.
  - The name gives a metric weight of 28 g or more next to a row in cups or spoons (row "3/4 cup", name "sugar (150 gr)"): convert the weight to oz and keep it: "sugar (5 1/4 oz)".
  - The name gives a metric weight under 28 g next to a row in spoons (row "1 tbsp", name "butter (~14 grams)"): remove the weight and its brackets.

# Do not change

- A US measurement that has no metric partner.
- A spoon, a cup, a pinch, a piece, a can, a glass, a time, a number that is not a measurement.
- The spelling or the wording of the author.`;

const metricIn = (text: string): Measurement[] => findMeasurements(text).filter((measurement) => measurement.system === "metric");

const exactLinesOf = (recipe: ConvertibleRecipe): string[] => [
  ...metricIn(recipe.description).map((measurement) => `D: ${exactValuesOf(measurement)}`),
  ...recipe.ingredients.flatMap((ingredient, position) => [
    ...metricIn(rowTextOf(ingredient)).map((measurement) => `I${position + 1}: ${exactValuesOf(measurement, ingredient.name)}`),
    ...metricIn(ingredient.name).map((measurement) => `N${position + 1}: ${exactValuesOf(measurement)}`),
  ]),
  ...recipe.steps.flatMap((step, position) => metricIn(step).map((measurement) => `S${position + 1}: ${exactValuesOf(measurement)}`)),
];

/** The message for one recipe: its lines, and the exact value of each metric measurement that the program finds. */
export const conversionRequestOf = (recipe: ConvertibleRecipe): string => {
  const exact = exactLinesOf(recipe);
  return [
    `Recipe: ${recipe.name}`,
    "",
    `D: ${recipe.description}`,
    ...recipe.ingredients.map(
      (ingredient, position) => `I${position + 1}: amount "${ingredient.amount}" | unit "${ingredient.unit}" | name "${ingredient.name}"`,
    ),
    ...recipe.steps.map((step, position) => `S${position + 1}: ${step}`),
    "",
    "Exact values (from a program):",
    ...(exact.length > 0 ? exact : ["The program found no metric measurement."]),
  ].join("\n");
};

/** The message of the second call: the first message, the answer that the check refused, and what the check found. */
export const correctionRequestOf = (recipe: ConvertibleRecipe, answer: ConversionAnswer, findings: readonly string[]): string =>
  [
    conversionRequestOf(recipe),
    "",
    "Your first answer was:",
    JSON.stringify(answer),
    "",
    "The program made those changes and found these problems:",
    ...findings.map((finding) => `- ${finding}`),
    "",
    "Send the complete answer again, with every row and every edit: the ones that were right, and the corrected ones. " +
      "Each `find` is text of the lines above, as they are before any change.",
  ].join("\n");
