import { describe, expect, it } from "vitest";
import { CONVERSION_SYSTEM, CONVERSION_TOOL, conversionRequestOf, correctionRequestOf } from "../../scripts/units-prompts";
import type { ConvertibleRecipe } from "../../scripts/units";

const recipe: ConvertibleRecipe = {
  name: "Plain cake",
  description: "A plain cake. One serving is about 100 g.",
  ingredients: [
    { amount: "500", unit: "g", name: "flour" },
    { amount: "2", unit: "pieces", name: "eggs" },
    { amount: "1", unit: "can", name: "condensed milk (395g)" },
  ],
  steps: ["Heat the oven to 180°C.", "Mix everything and bake for 40 minutes."],
};

describe("conversionRequestOf", () => {
  const request = conversionRequestOf(recipe);

  it("gives each text of the recipe a line id", () => {
    expect(request).toContain("D: A plain cake. One serving is about 100 g.");
    expect(request).toContain('I1: amount "500" | unit "g" | name "flour"');
    expect(request).toContain('I3: amount "1" | unit "can" | name "condensed milk (395g)"');
    expect(request).toContain("S1: Heat the oven to 180°C.");
    expect(request).toContain("S2: Mix everything and bake for 40 minutes.");
  });

  it("gives the exact value of each metric measurement, with the cups of a row that has a cup weight", () => {
    expect(request).toContain("I1: 500 g = 17.64 oz = 1.10 lb; at 125 g per cup = 4.00 cups");
    expect(request).toContain("N3: 395g = 13.93 oz");
    expect(request).toContain("S1: 180°C = 356°F");
    expect(request).toContain("D: 100 g = 3.53 oz");
  });

  it("gives no exact value for a line with no metric measurement", () => {
    expect(request).not.toContain("I2:  ");
    expect(request).not.toMatch(/^S2: .*=/m);
  });
});

describe("correctionRequestOf", () => {
  it("holds the first request, the refused answer, and each finding", () => {
    const answer = { rows: [{ index: 1, amount: "2", unit: "cups" }], edits: [] };
    const correction = correctionRequestOf(recipe, answer, ['S1: a metric amount is left: "180°C"']);
    expect(correction).toContain(conversionRequestOf(recipe));
    expect(correction).toContain('"amount":"2"');
    expect(correction).toContain('- S1: a metric amount is left: "180°C"');
  });
});

describe("CONVERSION_SYSTEM", () => {
  it("holds the cup weights that the check uses", () => {
    expect(CONVERSION_SYSTEM).toContain("125 g per cup");
    expect(CONVERSION_SYSTEM).toContain("227 g per cup");
  });

  it("tells the model to leave the weight after the name to the program", () => {
    expect(CONVERSION_SYSTEM).toContain("The program writes the exact weight in ounces after the name");
  });
});

describe("CONVERSION_TOOL", () => {
  it("asks for rows and edits", () => {
    expect(CONVERSION_TOOL.inputSchema).toMatchObject({ required: ["rows", "edits"] });
  });
});
