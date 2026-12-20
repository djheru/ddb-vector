/**
 * Measurements in recipe text, and the check of a conversion from metric units
 * to United States customary units.
 *
 * A model proposes the conversion of one recipe as a list of small changes: a
 * new amount and unit for an ingredient row, and exact replacements inside a
 * text. `applyConversion` makes those changes and checks each number with
 * arithmetic, so the model cannot change a word that is not a measurement, and
 * a wrong number becomes a finding. No model call happens here.
 */
import { INGREDIENT_AMOUNT_MAX_LENGTH, INGREDIENT_NAME_MAX_LENGTH, INGREDIENT_UNIT_MAX_LENGTH, isRecord } from "../functions/shared/types";
import type { Ingredient } from "../functions/shared/types";

export type Dimension = "weight" | "volume" | "length" | "temperature";
export type UnitSystem = "metric" | "us";

export interface Measurement {
  /** The place of the measurement in the text: `text.slice(start, end)`. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly system: UnitSystem;
  readonly dimension: Dimension;
  /** In the base unit of the dimension: grams, millilitres, centimetres, degrees Fahrenheit. */
  readonly low: number;
  /** Equal to `low` when the text gives one value and not a range. */
  readonly high: number;
}

/** A measurement with the size of its unit, which the join of "1 lb 2 oz" needs. */
interface SizedMeasurement extends Measurement {
  readonly unitSize: number;
}

const GRAMS_PER_OUNCE = 28.3495;
const OUNCES_PER_POUND = 16;
const GRAMS_PER_POUND = 453.592;
const ML_PER_TSP = 4.92892;
const ML_PER_TBSP = 14.7868;
const ML_PER_CUP = 236.588;
const ML_PER_FLUID_OUNCE = 29.5735;
const ML_PER_PINT = 473.176;
const ML_PER_QUART = 946.353;
const ML_PER_GALLON = 3785.41;
const CM_PER_INCH = 2.54;
const CM_PER_FOOT = 30.48;
const TSP_PER_CUP = 48;
const TBSP_PER_CUP = 16;

const fahrenheitOf = (celsius: number): number => (celsius * 9) / 5 + 32;

type UnitKind = "plain" | "bare-celsius" | "bare-fahrenheit" | "inch-mark" | "inch-word";

interface UnitSpec {
  /** A regular expression source. The match ignores case. */
  readonly pattern: string;
  readonly system: UnitSystem;
  readonly dimension: Dimension;
  /** Base units in one of this unit. A temperature has no size. */
  readonly size: number;
  readonly kind?: UnitKind;
}

const UNIT_SPECS: readonly UnitSpec[] = [
  { pattern: "kilograms?|kilos?|kg", system: "metric", dimension: "weight", size: 1000 },
  { pattern: "milligrams?|mg", system: "metric", dimension: "weight", size: 0.001 },
  { pattern: "dag|dkg", system: "metric", dimension: "weight", size: 10 },
  { pattern: "grammes?|grams?|gms?|gr|g", system: "metric", dimension: "weight", size: 1 },
  { pattern: "millilit(?:er|re)s?|ml", system: "metric", dimension: "volume", size: 1 },
  { pattern: "centilit(?:er|re)s?|cl", system: "metric", dimension: "volume", size: 10 },
  { pattern: "decilit(?:er|re)s?|dl", system: "metric", dimension: "volume", size: 100 },
  { pattern: "lit(?:er|re)s?|l", system: "metric", dimension: "volume", size: 1000 },
  { pattern: "centimet(?:er|re)s?|cm", system: "metric", dimension: "length", size: 1 },
  { pattern: "millimet(?:er|re)s?|mm", system: "metric", dimension: "length", size: 0.1 },
  { pattern: "[°º]\\s?C|℃|degrees?\\s+(?:celsius|centigrade|C)|celsius|centigrade", system: "metric", dimension: "temperature", size: 1 },
  { pattern: "C", system: "metric", dimension: "temperature", size: 1, kind: "bare-celsius" },
  { pattern: "pounds?|lbs?", system: "us", dimension: "weight", size: GRAMS_PER_POUND },
  { pattern: "fl\\.?\\s?oz|fluid\\s+ounces?", system: "us", dimension: "volume", size: ML_PER_FLUID_OUNCE },
  { pattern: "ounces?|oz", system: "us", dimension: "weight", size: GRAMS_PER_OUNCE },
  { pattern: "teaspoons?|tsps?", system: "us", dimension: "volume", size: ML_PER_TSP },
  { pattern: "tablespoons?|tbsps?|tbs", system: "us", dimension: "volume", size: ML_PER_TBSP },
  { pattern: "cups?", system: "us", dimension: "volume", size: ML_PER_CUP },
  { pattern: "pints?|pt", system: "us", dimension: "volume", size: ML_PER_PINT },
  { pattern: "quarts?|qts?", system: "us", dimension: "volume", size: ML_PER_QUART },
  { pattern: "gallons?|gal", system: "us", dimension: "volume", size: ML_PER_GALLON },
  { pattern: "inch(?:es)?", system: "us", dimension: "length", size: CM_PER_INCH },
  { pattern: "[\"″]", system: "us", dimension: "length", size: CM_PER_INCH, kind: "inch-mark" },
  { pattern: "in", system: "us", dimension: "length", size: CM_PER_INCH, kind: "inch-word" },
  { pattern: "feet|foot|ft", system: "us", dimension: "length", size: CM_PER_FOOT },
  { pattern: "[°º]\\s?F|℉|degrees?\\s+(?:fahrenheit|F)|fahrenheit", system: "us", dimension: "temperature", size: 1 },
  { pattern: "F", system: "us", dimension: "temperature", size: 1, kind: "bare-fahrenheit" },
];

// The numerator and the denominator of each fraction sign.
const VULGAR_PARTS: Readonly<Record<string, readonly [number, number]>> = {
  "½": [1, 2],
  "⅓": [1, 3],
  "⅔": [2, 3],
  "¼": [1, 4],
  "¾": [3, 4],
  "⅕": [1, 5],
  "⅙": [1, 6],
  "⅛": [1, 8],
  "⅜": [3, 8],
  "⅝": [5, 8],
  "⅞": [7, 8],
};
const VULGAR_FRACTIONS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(VULGAR_PARTS).map(([sign, [numerator, denominator]]) => [sign, numerator / denominator]),
);
const VULGAR = `[${Object.keys(VULGAR_PARTS).join("")}]`;
const SLASH = "[/⁄]";
// "1 1/2", "1/2", "1½", "½", "2.5", "2,5", ".5"
const NUMBER = `(?:\\d+\\s+\\d+\\s?${SLASH}\\s?\\d+|\\d+\\s?${SLASH}\\s?\\d+|\\d+(?:[.,]\\d+)?\\s?${VULGAR}|${VULGAR}|\\d+(?:[.,]\\d+)?|\\.\\d+)`;
const UNIT = UNIT_SPECS.map((spec) => spec.pattern).join("|");
// A number, an optional second number of a range ("2-3", "2 to 3", "80°-85"), and a unit.
// "10-inch" has a hyphen between the number and the unit. The number can stand after the "x" of a size or a pack: "20x30cm", "2x400g".
const MEASUREMENT = new RegExp(
  `(?:(?<![\\w.,])|(?<=\\d\\s?[x×]\\s?))(${NUMBER})(?:(?:\\s?[°º])?\\s*(?:-|–|—|\\bto\\b)\\s*(${NUMBER}))?(\\s*-?\\s*)(${UNIT})(?![A-Za-z])`,
  "gi",
);
const SPEC_MATCHERS: readonly { readonly spec: UnitSpec; readonly whole: RegExp }[] = UNIT_SPECS.map((spec) => ({
  spec,
  whole: new RegExp(`^(?:${spec.pattern})$`, "i"),
}));

// "2 C flour" is two cups in some American recipes, and no kitchen works at 2 °C.
const BARE_CELSIUS_MIN = 30;
const BARE_FAHRENHEIT_MIN = 60;
// "220c" and "400f" are oven settings. A small "c" after a smaller number is cups: "2 c flour".
const SMALL_LETTER_TEMPERATURE_MIN = 100;
// "2 in the pan" is not two inches. The word counts as inches before a bracket, a full stop, or a word of size.
const AFTER_INCH_WORD =
  /^\s*(?:[).,;/]|$|-?\s*(?:thick|wide|long|deep|high|tall|diameter|across|apart|cubes?|pieces?|slices?|rounds?|squares?|strips?|chunks?|lengths?|dice|pan|skillet|tin|dish)\b)/i;
const THOUSANDS = /^[1-9]\d{0,2},\d{3}$/;

const decimalOf = (text: string): number =>
  Number(THOUSANDS.test(text) ? text.replace(",", "") : text.replace(",", "."));

const numberOf = (raw: string): number => {
  const text = raw.trim();
  const mixed = new RegExp(`^(\\d+)\\s+(\\d+)\\s?${SLASH}\\s?(\\d+)$`).exec(text);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const fraction = new RegExp(`^(\\d+)\\s?${SLASH}\\s?(\\d+)$`).exec(text);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const vulgar = new RegExp(`^(\\d+(?:[.,]\\d+)?)?\\s?(${VULGAR})$`).exec(text);
  if (vulgar) return (vulgar[1] === undefined ? 0 : decimalOf(vulgar[1])) + (VULGAR_FRACTIONS[vulgar[2] ?? ""] ?? 0);
  return decimalOf(text);
};

// The number before the "x" of a size: the "20" of "20x30cm", the first "1/2" of "1/2 x 1/2 inch".
// A slash after a digit is the slash of a fraction ("1/2x"), and the number after it is no number of its own. A slash after a unit parts two sizes ("35cm/10x14in").
const SIZE_NUMBER_BEFORE = new RegExp(`(?<![\\w.,])(?<!\\d\\s?/)(${NUMBER})\\s?[x×]\\s?$`);

const specOf = (unitText: string): UnitSpec | undefined => SPEC_MATCHERS.find(({ whole }) => whole.test(unitText))?.spec;

const isRange = (measurement: Measurement): boolean => measurement.low !== measurement.high;

// "1 lb 2 oz" and "3/4 cup plus 2 tbsp" are one amount.
const JOIN_GAP = /^\s*(?:(?:\+|plus)\s*)?$/i;

const joinCompounds = (found: readonly SizedMeasurement[], text: string): SizedMeasurement[] => {
  const joined: SizedMeasurement[] = [];
  for (const current of found) {
    const previous = joined.at(-1);
    const joins =
      previous !== undefined &&
      previous.system === "us" &&
      current.system === "us" &&
      previous.dimension === current.dimension &&
      current.dimension !== "temperature" &&
      !isRange(previous) &&
      !isRange(current) &&
      previous.unitSize > current.unitSize &&
      JOIN_GAP.test(text.slice(previous.end, current.start));
    if (previous !== undefined && joins) {
      joined[joined.length - 1] = {
        ...previous,
        end: current.end,
        text: text.slice(previous.start, current.end),
        low: previous.low + current.low,
        high: previous.high + current.high,
        unitSize: current.unitSize,
      };
    } else {
      joined.push(current);
    }
  }
  return joined;
};

/**
 * The other sides of a size, which stand before the last number and have no unit of their own:
 * "20x30cm" is 20 cm and 30 cm. The sides come back in the order of the text.
 */
const sidesBefore = (text: string, end: number, spec: UnitSpec): SizedMeasurement[] => {
  const side = SIZE_NUMBER_BEFORE.exec(text.slice(0, end));
  const number = side?.[1];
  if (side === null || number === undefined) return [];
  const value = numberOf(number) * spec.size;
  const measurement: SizedMeasurement = {
    start: side.index,
    end: side.index + number.length,
    text: number,
    system: spec.system,
    dimension: spec.dimension,
    low: value,
    high: value,
    unitSize: spec.size,
  };
  return [...sidesBefore(text, side.index, spec), measurement];
};

/** Every measurement of the text with a unit that this module knows, in the order of the text. */
export const findMeasurements = (text: string): Measurement[] => {
  const found: SizedMeasurement[] = [];
  for (const match of text.matchAll(MEASUREMENT)) {
    const [whole, first, second, gap, unitText] = match;
    if (first === undefined || unitText === undefined || match.index === undefined) continue;
    const spec = specOf(unitText);
    if (spec === undefined) continue;
    const start = match.index;
    const end = start + whole.length;
    const low = numberOf(first);
    const high = second === undefined ? low : numberOf(second);
    if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
    const isSmallLetter = unitText !== unitText.toUpperCase();
    if (spec.kind === "bare-celsius" && low < (isSmallLetter ? SMALL_LETTER_TEMPERATURE_MIN : BARE_CELSIUS_MIN)) continue;
    if (spec.kind === "bare-fahrenheit" && low < (isSmallLetter ? SMALL_LETTER_TEMPERATURE_MIN : BARE_FAHRENHEIT_MIN)) continue;
    if (spec.kind === "inch-mark" && gap !== "") continue;
    // "14in" with no space is a size. "2 in the pan" is not.
    if (spec.kind === "inch-word" && gap !== "" && !AFTER_INCH_WORD.test(text.slice(end))) continue;
    const toBase = (value: number): number =>
      spec.dimension === "temperature" ? (spec.system === "metric" ? fahrenheitOf(value) : value) : value * spec.size;
    if (spec.dimension === "length") found.push(...sidesBefore(text, start, spec));
    found.push({
      start,
      end,
      text: whole,
      system: spec.system,
      dimension: spec.dimension,
      low: toBase(low),
      high: toBase(high),
      unitSize: spec.size,
    });
  }
  return joinCompounds(found, text).map(({ unitSize: _unitSize, ...measurement }) => measurement);
};

const metricOf = (text: string): Measurement[] => findMeasurements(text).filter((measurement) => measurement.system === "metric");
const usOf = (text: string): Measurement[] => findMeasurements(text).filter((measurement) => measurement.system === "us");

// A cook rounds to a measure that the kitchen has: 250 ml becomes 1 cup (5.4 % less).
const RELATIVE_ROOM = { weight: 0.06, volume: 0.06, length: 0.08 } as const;
// A small amount cannot be closer than the smallest step of the measure: 1/8 oz, 1/8 tsp, 1/8 inch.
const ABSOLUTE_ROOM = { weight: GRAMS_PER_OUNCE / 8, volume: ML_PER_TSP / 8, length: CM_PER_INCH / 8 } as const;
// An oven or a pan of oil is set in steps of 25 °F. A lower temperature (meat, sugar, dough) is read from a thermometer.
const SET_TEMPERATURE_FROM_F = 255;
const SET_TEMPERATURE_ROOM_F = 13;
const READ_TEMPERATURE_ROOM_F = 3;

/** True when `actual` is a fair kitchen value for `expected`. Both are in the base unit of the dimension. */
export const isClose = (dimension: Dimension, expected: number, actual: number): boolean => {
  const difference = Math.abs(actual - expected);
  if (dimension === "temperature") {
    return difference <= (expected >= SET_TEMPERATURE_FROM_F ? SET_TEMPERATURE_ROOM_F : READ_TEMPERATURE_ROOM_F);
  }
  return difference <= Math.max(RELATIVE_ROOM[dimension] * Math.abs(expected), ABSOLUTE_ROOM[dimension]);
};

const sameAmount = (expected: Measurement, actual: Measurement): boolean =>
  expected.dimension === actual.dimension &&
  isClose(expected.dimension, expected.low, actual.low) &&
  isClose(expected.dimension, expected.high, actual.high);

const QUARTERS = ["", " 1/4", " 1/2", " 3/4"] as const;
const QUARTERS_PER_UNIT = 4;

const quartersOf = (value: number): string => {
  const quarters = Math.round(value * QUARTERS_PER_UNIT);
  const whole = Math.floor(quarters / QUARTERS_PER_UNIT);
  const part = QUARTERS[quarters % QUARTERS_PER_UNIT] ?? "";
  return whole === 0 ? part.trim() || "0" : `${whole}${part}`;
};

/** A weight in grams as ounces in quarter steps, or as pounds and whole ounces from one pound. */
export const formatOunces = (grams: number): string => {
  const ounces = grams / GRAMS_PER_OUNCE;
  if (Math.round(ounces * QUARTERS_PER_UNIT) < OUNCES_PER_POUND * QUARTERS_PER_UNIT) return `${quartersOf(ounces)} oz`;
  const whole = Math.round(ounces);
  const pounds = Math.floor(whole / OUNCES_PER_POUND);
  const rest = whole % OUNCES_PER_POUND;
  return rest === 0 ? `${pounds} lb` : `${pounds} lb ${rest} oz`;
};

interface CupWeight {
  /** What the line covers, in words for the model. */
  readonly label: string;
  readonly pattern: RegExp;
  /** Grams in one US cup. `undefined`: the ingredient stays a weight. */
  readonly gramsPerCup: number | undefined;
}

/**
 * The weight of one US cup of an ingredient, by the words of its name. The
 * first line that matches wins, so the line for "buttermilk" stands before the
 * line for "butter". The same numbers go to the model as the table to use.
 */
const CUP_WEIGHTS: readonly CupWeight[] = [
  { label: "grated parmesan, pecorino, or grana", pattern: /(grated|shredded).*(parmesan|parmigiano|pecorino|grana)|(parmesan|parmigiano|pecorino|grana).*(grated|shredded)/i, gramsPerCup: 90 },
  { label: "other grated or shredded cheese", pattern: /(grated|shredded).*cheese|cheese.*(grated|shredded)/i, gramsPerCup: 113 },
  // A cook buys and cuts these by weight, whatever other word the name holds ("milk chocolate", "butter beans", "buttered cookies", "tuna in oil").
  {
    label: "stays a weight",
    pattern:
      /chocolate(?! chips)|ice cream|cookies?\b|biscuits?\b|crackers?\b|rice cakes?|\bacid\b|tortilla|noodle|pasta|spaghetti|macaroni|vermicelli|rice paper|sprouts?\b|snap peas|green beans|butter beans|butternut|butterhead|butter lettuce|chestnut|stock cubes?|bouillon|fresh yeast|brewer|compressed yeast|cake yeast|cheddar|mozzarella|scamorza|feta|halloumi|paneer|tofu|^(?!.*\b(?:stock|broth)\b).*\b(?:beef|chicken|lamb|turkey|bacon|steak|sausages?|tuna|salmon|shrimps?|prawns?|fish|sardines?|anchov(?:y|ies))\b/i,
    gramsPerCup: undefined,
  },
  { label: "almond flour, almond meal, ground almonds", pattern: /almond (flour|meal)|ground almonds?/i, gramsPerCup: 100 },
  { label: "rice flour", pattern: /rice flour/i, gramsPerCup: 160 },
  { label: "semolina", pattern: /semolina/i, gramsPerCup: 170 },
  { label: "cornmeal, polenta", pattern: /corn\s?meal|polenta/i, gramsPerCup: 150 },
  { label: "cornstarch, cornflour, potato starch, arrowroot", pattern: /corn\s?starch|corn\s?flour|starch|arrowroot/i, gramsPerCup: 125 },
  { label: "cake flour", pattern: /cake flour/i, gramsPerCup: 115 },
  { label: "every other flour (all-purpose, plain, bread, wheat, whole wheat, spelt, rye)", pattern: /flour/i, gramsPerCup: 125 },
  { label: "powdered, icing, or confectioners' sugar", pattern: /(powdered|icing|confectioner'?s'?) sugar/i, gramsPerCup: 120 },
  { label: "brown sugar, muscovado, demerara", pattern: /brown sugar|muscovado|demerara/i, gramsPerCup: 215 },
  { label: "every other sugar (granulated, caster, cane, vanilla)", pattern: /sugar/i, gramsPerCup: 200 },
  { label: "honey, syrup, molasses, treacle", pattern: /honey|syrup|molasses|treacle/i, gramsPerCup: 340 },
  { label: "peanut butter, other nut butter, tahini", pattern: /(peanut|almond|nut|cocoa) butter|tahini/i, gramsPerCup: 255 },
  { label: "buttermilk", pattern: /butter\s?milk/i, gramsPerCup: 240 },
  { label: "butter, margarine, ghee (1 tbsp is 14 g)", pattern: /butter|margarine|ghee/i, gramsPerCup: 227 },
  { label: "lard, shortening", pattern: /\blard\b|shortening/i, gramsPerCup: 205 },
  { label: "oil", pattern: /\boil\b/i, gramsPerCup: 218 },
  { label: "sweetened condensed milk", pattern: /condensed milk/i, gramsPerCup: 306 },
  { label: "milk powder", pattern: /milk powder|powdered milk/i, gramsPerCup: 125 },
  { label: "cream cheese, mascarpone, ricotta, quark, cottage cheese", pattern: /cream cheese|mascarpone|ricotta|quark|cottage cheese/i, gramsPerCup: 235 },
  { label: "sour cream, crème fraîche, yogurt, kefir", pattern: /sour cream|cr[èe]me fra[îi]che|yogh?urt|kefir/i, gramsPerCup: 240 },
  { label: "tomato paste", pattern: /tomato (paste|concentrate)/i, gramsPerCup: 260 },
  { label: "cream of tartar", pattern: /cream of tartar/i, gramsPerCup: 160 },
  { label: "cream", pattern: /\bcream\b/i, gramsPerCup: 235 },
  { label: "milk, water, stock, broth, juice, wine, beer, vinegar, passata, tomato sauce or puree", pattern: /\bmilk\b|\bwater\b|\bstock\b|\bbroth\b|\bjuice\b|\bwine\b|\bbeer\b|passata|tomato (sauce|puree|purée)|vinegar/i, gramsPerCup: 240 },
  { label: "cooked rice", pattern: /cooked rice/i, gramsPerCup: 180 },
  { label: "uncooked rice", pattern: /\brice\b/i, gramsPerCup: 190 },
  { label: "lentils, split peas, dried beans, dried chickpeas", pattern: /lentils?|split peas|\bd(?:a|aa|ha)l\b|(dried|dry) (\w+ )?(beans|chickpeas|peas)/i, gramsPerCup: 195 },
  { label: "couscous, bulgur, quinoa, barley, millet, buckwheat", pattern: /couscous|bulgh?ur|quinoa|barley|millet|buckwheat/i, gramsPerCup: 180 },
  { label: "rolled oats, oat flakes, oatmeal", pattern: /\boats?\b|oatmeal|oat flakes/i, gramsPerCup: 90 },
  { label: "cocoa powder", pattern: /cocoa|cacao/i, gramsPerCup: 90 },
  { label: "panko", pattern: /panko/i, gramsPerCup: 55 },
  { label: "dry breadcrumbs", pattern: /bread\s?crumbs/i, gramsPerCup: 110 },
  { label: "chocolate chips", pattern: /chocolate chips/i, gramsPerCup: 170 },
  { label: "chopped, crushed, or ground nuts", pattern: /(chopped|crushed|ground).*(nuts?|almonds?|walnuts?|hazelnuts?|pecans?|pistachios?|peanuts?)\b|(nuts?|almonds?|walnuts?|hazelnuts?|pecans?|pistachios?|peanuts?)\b.*(chopped|crushed|ground)/i, gramsPerCup: 115 },
  { label: "shredded or desiccated coconut", pattern: /coconut/i, gramsPerCup: 85 },
  { label: "raisins, sultanas, currants", pattern: /raisins?|sultanas?|currants/i, gramsPerCup: 150 },
  { label: "kosher, coarse, or flaky salt (1 tsp is 4.5 g)", pattern: /kosher salt|coarse salt|flaky salt|salt flakes/i, gramsPerCup: 215 },
  { label: "table salt, fine salt, salt (1 tsp is 6 g)", pattern: /\bsalt\b/i, gramsPerCup: 290 },
  { label: "baking powder (1 tsp is 4.6 g)", pattern: /baking powder/i, gramsPerCup: 220 },
  { label: "baking soda, bicarbonate of soda (1 tsp is 5.5 g)", pattern: /baking soda|bicarbonate|bicarb/i, gramsPerCup: 265 },
  { label: "nutritional yeast", pattern: /nutritional yeast/i, gramsPerCup: 70 },
  { label: "dry yeast: instant, active dry (1 tsp is 3 g; fresh yeast stays a weight)", pattern: /yeast/i, gramsPerCup: 150 },
  { label: "powdered gelatin (1 tsp is 3 g)", pattern: /gelatine?/i, gramsPerCup: 145 },
  { label: "dried leaf herbs: oregano, thyme, basil, parsley, mint, dill (1 tsp is 1 g)", pattern: /dried (oregano|thyme|basil|parsley|mint|dill|herbs)|\boregano\b/i, gramsPerCup: 50 },
  { label: "ground spices: cinnamon, paprika, cumin, turmeric, pepper, curry powder (1 tsp is 2.5 g)", pattern: /cinnamon|paprika|cumin|turmeric|curry powder|cayenne|nutmeg|allspice|garam masala|sumac|(black|white|ground) pepper|ground (ginger|coriander|cloves|cardamom)|(garlic|onion|chil+i) powder|\bspices?\b/i, gramsPerCup: 120 },
];

/** Grams in one US cup of the ingredient, or `undefined` when a cook buys and weighs it. */
export const gramsPerCupOf = (ingredientName: string): number | undefined =>
  CUP_WEIGHTS.find(({ pattern }) => pattern.test(ingredientName))?.gramsPerCup;

/** The table of cup weights as text for a prompt, one line for each kind of ingredient. */
export const cupWeightLines = (): string[] =>
  CUP_WEIGHTS.filter((line) => line.gramsPerCup !== undefined).map((line) => `- ${line.gramsPerCup} g per cup: ${line.label}`);

const HINT_DECIMALS = 2;
const fixed = (value: number): string => value.toFixed(HINT_DECIMALS);
const rangeOf = (measurement: Measurement, write: (value: number) => string): string =>
  isRange(measurement) ? `${write(measurement.low)}-${write(measurement.high)}` : write(measurement.low);

// The smallest cup measure of a kitchen is 1/4 cup. Under it a cook takes spoons.
const SMALLEST_CUP = 0.25;
const TSP_FROM_ML = 15;
const TBSP_FROM_ML = 60;
const QUARTS_FROM_ML = 900;

const volumeOfWeight = (measurement: Measurement, gramsPerCup: number): string => {
  const cups = measurement.low / gramsPerCup;
  if (cups >= SMALLEST_CUP) return `${rangeOf(measurement, (grams) => fixed(grams / gramsPerCup))} cups`;
  if (cups * TBSP_PER_CUP >= 1) return `${rangeOf(measurement, (grams) => fixed((grams / gramsPerCup) * TBSP_PER_CUP))} tbsp`;
  return `${rangeOf(measurement, (grams) => fixed((grams / gramsPerCup) * TSP_PER_CUP))} tsp`;
};

/**
 * The exact US values of a metric measurement, as text for the model and for a
 * finding. With the name of an ingredient that has a cup weight, the text also
 * gives the volume of the weight.
 */
export const exactValuesOf = (measurement: Measurement, ingredientName?: string): string => {
  const { text, dimension } = measurement;
  if (dimension === "temperature") return `${text} = ${rangeOf(measurement, (value) => String(Math.round(value)))}°F`;
  if (dimension === "length") return `${text} = ${rangeOf(measurement, (value) => fixed(value / CM_PER_INCH))} inch`;
  if (dimension === "volume") {
    if (measurement.low < TSP_FROM_ML) return `${text} = ${rangeOf(measurement, (value) => fixed(value / ML_PER_TSP))} tsp`;
    if (measurement.low < TBSP_FROM_ML) return `${text} = ${rangeOf(measurement, (value) => fixed(value / ML_PER_TBSP))} tbsp`;
    const cups = `${text} = ${rangeOf(measurement, (value) => fixed(value / ML_PER_CUP))} cups = ${rangeOf(measurement, (value) => fixed(value / ML_PER_FLUID_OUNCE))} fl oz`;
    return measurement.low < QUARTS_FROM_ML ? cups : `${cups} = ${rangeOf(measurement, (value) => fixed(value / ML_PER_QUART))} quarts`;
  }
  const ounces = `${text} = ${rangeOf(measurement, (value) => fixed(value / GRAMS_PER_OUNCE))} oz`;
  const weight = measurement.low < GRAMS_PER_POUND ? ounces : `${ounces} = ${rangeOf(measurement, (value) => fixed(value / GRAMS_PER_POUND))} lb`;
  const gramsPerCup = ingredientName === undefined ? undefined : gramsPerCupOf(ingredientName);
  return gramsPerCup === undefined ? weight : `${weight}; at ${gramsPerCup} g per cup = ${volumeOfWeight(measurement, gramsPerCup)}`;
};

export interface ConvertibleRecipe {
  readonly name: string;
  readonly description: string;
  readonly ingredients: readonly Ingredient[];
  readonly steps: readonly string[];
}

export const rowTextOf = (ingredient: Pick<Ingredient, "amount" | "unit">): string => `${ingredient.amount} ${ingredient.unit}`.trim();

// A metric unit as a word, with no number in front of it: "add 1 more liter". "gram flour" is chickpea flour.
const METRIC_WORD =
  /\b(?:kilograms?|kilos?|grammes?|grams?(?! (?:flour|dal))|millilit(?:er|re)s?|centilit(?:er|re)s?|decilit(?:er|re)s?|lit(?:er|re)s?|centimet(?:er|re)s?|millimet(?:er|re)s?|celsius|centigrade)\b|[°º]\s?C\b|℃/gi;

/** The text with a space in the place of each measurement. */
const withoutMeasurements = (text: string): string => {
  let rest = "";
  let position = 0;
  for (const measurement of findMeasurements(text)) {
    rest += `${text.slice(position, measurement.start)} `;
    position = measurement.end;
  }
  return rest + text.slice(position);
};

const metricWordsOf = (text: string): string[] => withoutMeasurements(text).match(METRIC_WORD) ?? [];

const textsOf = (recipe: ConvertibleRecipe): string[] => [
  recipe.name,
  recipe.description,
  ...recipe.steps,
  ...recipe.ingredients.flatMap((ingredient) => [rowTextOf(ingredient), ingredient.name]),
];

/** True when a text of the recipe holds a metric measurement, or a metric unit as a word. */
export const needsConversion = (recipe: ConvertibleRecipe): boolean =>
  textsOf(recipe).some((text) => metricOf(text).length > 0 || metricWordsOf(text).length > 0);

export interface RowChange {
  /** The number of the ingredient row, from 1. */
  readonly index: number;
  readonly amount: string;
  readonly unit: string;
}

export interface TextEdit {
  /** `D` for the description, `S<n>` for step n, `N<n>` for the name of ingredient n. */
  readonly line: string;
  readonly find: string;
  readonly replace: string;
}

export interface ConversionAnswer {
  readonly rows: readonly RowChange[];
  readonly edits: readonly TextEdit[];
}

const LINE_ID = /^(?:D|[NS][1-9]\d*)$/;

const parseRowChange = (value: unknown): RowChange | undefined =>
  isRecord(value) &&
  typeof value.index === "number" &&
  Number.isInteger(value.index) &&
  value.index >= 1 &&
  typeof value.amount === "string" &&
  typeof value.unit === "string"
    ? { index: value.index, amount: value.amount.trim(), unit: value.unit.trim() }
    : undefined;

const parseTextEdit = (value: unknown): TextEdit | undefined =>
  isRecord(value) &&
  typeof value.line === "string" &&
  LINE_ID.test(value.line) &&
  typeof value.find === "string" &&
  value.find.length > 0 &&
  typeof value.replace === "string"
    ? { line: value.line, find: value.find, replace: value.replace }
    : undefined;

/** Reads the tool input of the model. `undefined` when it does not have the agreed shape. */
export const parseConversionAnswer = (value: unknown): ConversionAnswer | undefined => {
  if (!isRecord(value) || !Array.isArray(value.rows) || !Array.isArray(value.edits)) return undefined;
  const rows = value.rows.map(parseRowChange);
  const edits = value.edits.map(parseTextEdit);
  if (rows.some((row) => row === undefined) || edits.some((edit) => edit === undefined)) return undefined;
  return { rows: rows as RowChange[], edits: edits as TextEdit[] };
};

export interface Conversion {
  readonly recipe: ConvertibleRecipe;
  /** What the check refuses. An empty list means that arithmetic agrees with every change. */
  readonly findings: readonly string[];
  /** One line for each change, for a person to read. */
  readonly changes: readonly string[];
}

// A word that tells how exact an amount is can come or go with the unit: "~150 g" becomes "about 3/4 cup".
const LOOSE_WORDS: ReadonlySet<string> = new Set(["about", "approx", "approximately", "around", "roughly", "scant", "generous", "plus", "and", "or", "to"]);

const VULGAR_SIGN = new RegExp(VULGAR, "g");

/** The words of a text that are not a measurement, in lower case. "½ stick" and "1/2 stick" are the same words. Two texts with the same words differ in measurements only. */
const wordsOutsideMeasurements = (text: string): string =>
  withoutMeasurements(text)
    .replace(VULGAR_SIGN, (sign) => ` ${(VULGAR_PARTS[sign] ?? []).join("/")}`)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0 && !LOOSE_WORDS.has(word))
    .join(" ");

const countOf = (text: string, part: string): number => text.split(part).length - 1;

/** Removes what a removed measurement leaves behind: empty brackets, two spaces, a space before a comma. */
const tidy = (text: string): string =>
  text
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .trim();

// The room between a weight and the cups that the model writes for it. The model has the cup weight of
// the table, so the room is for the step of a kitchen measure only: 250 g of butter is not 1 cup.
const CUP_WEIGHT_ROOM = 0.08;
// The room for the cups that the author wrote next to the weight. A cup of the author is not a cup of the table.
const AUTHOR_CUP_WEIGHT_ROOM = 0.2;
// A spoon amount of 5 g cannot be closer than a quarter teaspoon of salt.
const CUP_WEIGHT_ROOM_GRAMS = 1.5;
// From one ounce the exact weight stays next to the cups, for the cook with a scale.
const KEEP_WEIGHT_FROM_GRAMS = 28;

const volumeFitsWeight = (weight: Measurement, volume: Measurement, gramsPerCup: number, room: number): boolean => {
  const fits = (grams: number, millilitres: number): boolean =>
    Math.abs((millilitres / ML_PER_CUP) * gramsPerCup - grams) <= Math.max(room * grams, CUP_WEIGHT_ROOM_GRAMS);
  return fits(weight.low, volume.low) && fits(weight.high, volume.high);
};

// The room between the two amounts that an author wrote for one thing: "1 pound spaghetti (500g)".
const AUTHOR_PAIR_ROOM = 0.15;

/**
 * True when an author can mean the same thing with the two amounts. `undefined`
 * for a weight and a volume of an ingredient with no cup weight on file: no program can tell.
 */
const isAuthorPair = (left: Measurement, right: Measurement, gramsPerCup: number | undefined): boolean | undefined => {
  if (left.dimension === right.dimension) {
    if (left.dimension === "temperature") return sameAmount(left, right);
    const near = (one: number, other: number): boolean => Math.abs(one - other) <= AUTHOR_PAIR_ROOM * Math.max(one, other);
    return near(left.low, right.low) && near(left.high, right.high);
  }
  const weight = [left, right].find((measurement) => measurement.dimension === "weight");
  const volume = [left, right].find((measurement) => measurement.dimension === "volume");
  if (weight === undefined || volume === undefined) return false;
  return gramsPerCup === undefined ? undefined : volumeFitsWeight(weight, volume, gramsPerCup, AUTHOR_CUP_WEIGHT_ROOM);
};

const escapeForPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The name without the bracket that holds this amount and nothing else: "chocolate (1¾ oz)", "flour (or 3/4 cup)". `undefined` when there is no such bracket. */
const withoutLoneBracket = (name: string, amount: Measurement): string | undefined => {
  const bracket = new RegExp(`\\(\\s*(?:or|about|approx\\.?|approximately|~)?\\s*${escapeForPattern(amount.text)}\\s*\\)`, "i");
  return bracket.test(name) ? tidy(name.replace(bracket, "")) : undefined;
};

/**
 * "1 lb" with the unit "oz" is one pound, and "1 quart" with no unit is one quart: the answer wrote
 * the unit in the amount. The check reads the result like every other row.
 */
const withUnitOutOfAmount = (row: RowChange): RowChange => {
  const whole = `${row.amount} ${row.unit}`;
  if (row.unit !== "" && usOf(whole).some((measurement) => measurement.text === whole)) return row;
  const unitIsSpare = row.unit === "" || specOf(row.unit)?.system === "us";
  if (!unitIsSpare || !usOf(row.amount).some((measurement) => measurement.text === row.amount)) return row;
  const parts = /^(.*?)\s*([A-Za-z.]+)$/.exec(row.amount);
  const [amount, unit] = [parts?.[1] ?? "", parts?.[2] ?? ""];
  return amount.length > 0 && specOf(unit)?.system === "us" ? { ...row, amount, unit } : row;
};

const quoted = (texts: readonly string[]): string => texts.map((text) => `"${text}"`).join(", ");

const weightTextOf = (weight: Measurement): string => {
  if (!isRange(weight)) return formatOunces(weight.low);
  const low = formatOunces(weight.low);
  const high = formatOunces(weight.high);
  return !low.includes("lb") && !high.includes("lb") ? `${low.slice(0, -" oz".length)}-${high}` : `${low} to ${high}`;
};

const HAS_DECIMAL = /\d[.,]\d/;
const decimalsIn = (text: string): string[] =>
  usOf(text)
    .filter((measurement) => HAS_DECIMAL.test(measurement.text))
    .map((measurement) => measurement.text);

// A scale and a ruler have halves, thirds, quarters, eighths, and sixteenths.
const KITCHEN_DENOMINATORS: ReadonlySet<number> = new Set([2, 3, 4, 8, 16]);
const OTHER_FRACTIONS_ADVICE = "write halves, thirds, quarters, or eighths";

interface FractionRule {
  /** The size of the unit in millilitres: the rule is for this measure. */
  readonly unitSize: number;
  readonly denominators: ReadonlySet<number>;
  readonly advice: string;
}

// The fractions that each measure has. A cup has no eighth (that is 2 tbsp), and a tablespoon has no third (that is 1 tsp).
const FRACTION_RULES: readonly FractionRule[] = [
  { unitSize: ML_PER_CUP, denominators: new Set([2, 3, 4]), advice: "write cups in halves, thirds, or quarters, and tablespoons for a smaller step" },
  { unitSize: ML_PER_TBSP, denominators: new Set([2]), advice: "write tablespoons in whole numbers or halves, and teaspoons for a smaller step" },
  { unitSize: ML_PER_TSP, denominators: new Set([2, 4, 8]), advice: "write teaspoons in halves, quarters, or eighths" },
];

interface OddFraction {
  readonly measurement: Measurement;
  readonly advice: string;
}

const FRACTION = new RegExp(`\\d+\\s?${SLASH}\\s?(\\d+)`, "g");

/** The new US amounts with a fraction that their measure does not have. The unit of a fraction is the first unit after it. */
const oddFractionsIn = (text: string): OddFraction[] =>
  usOf(text).flatMap((measurement): OddFraction[] => {
    for (const match of measurement.text.matchAll(FRACTION)) {
      const after = measurement.text.slice(match.index + match[0].length);
      const spec = (after.match(/[A-Za-z]+/g) ?? []).map(specOf).find((found) => found !== undefined);
      const rule = FRACTION_RULES.find((candidate) => spec?.dimension === "volume" && spec.size === candidate.unitSize);
      if ((rule?.denominators ?? KITCHEN_DENOMINATORS).has(Number(match[1]))) continue;
      return [{ measurement, advice: rule?.advice ?? OTHER_FRACTIONS_ADVICE }];
    }
    return [];
  });

/** What is wrong with the way a new US amount is written. A fraction of the author ("2⅛ cups") can stay. */
const formFindingsOf = (id: string, text: string, ofAuthor: readonly Measurement[]): string[] => [
  ...decimalsIn(text).map((decimal) => `${id}: write a fraction and no decimal number: "${decimal}"`),
  ...oddFractionsIn(text)
    .filter(({ measurement }) => !ofAuthor.some((amount) => sameAmount(amount, measurement)))
    .map(({ measurement, advice }) => `${id}: ${advice}: "${measurement.text}"`),
];

// Two amounts of an author that mean the same thing stand side by side: "130g (2/3 cup)", "350 F/175 C".
const PAIR_GAP = /^[\s()[\]/=~,]*(?:or|about|approx\.?|approximately)?[\s()[\]/=~]*$/i;
const standTogether = (text: string, left: Measurement, right: Measurement): boolean => {
  const [first, second] = left.start <= right.start ? [left, right] : [right, left];
  return PAIR_GAP.test(text.slice(first.end, second.start));
};

/** The pairs of equal US amounts that stand side by side in a text: "12-inch (~12-inch)". */
const repeatedAmountsOf = (text: string): [Measurement, Measurement][] => {
  const us = usOf(text);
  return us.flatMap((left, position): [Measurement, Measurement][] => {
    const right = us[position + 1];
    return right !== undefined && sameAmount(left, right) && standTogether(text, left, right) ? [[left, right]] : [];
  });
};

const PLURAL_UNITS: Readonly<Record<string, string>> = { cup: "cups", quart: "quarts", inch: "inches" };
const SINGULAR_UNITS: Readonly<Record<string, string>> = { cups: "cup", quarts: "quart", inches: "inch" };

/** "cups" for an amount above one and "cup" for one or less, whatever the answer wrote. */
const unitFor = (amount: string, unit: string): string => {
  const measurement = findMeasurements(`${amount} ${unit}`);
  const only = measurement.length === 1 ? measurement[0] : undefined;
  if (only === undefined || only.text !== `${amount} ${unit}`) return unit;
  const one = findMeasurements(`1 ${unit}`)[0]?.low;
  if (one === undefined) return unit;
  const many = only.high > one * (1 + Number.EPSILON);
  return (many ? PLURAL_UNITS[unit] : SINGULAR_UNITS[unit]) ?? unit;
};

// A unit that stands inside the amount of a compound: the "cup" of "2 cup plus 2" with the unit "tbsp".
const UNIT_IN_AMOUNT = new RegExp(`(${NUMBER})(\\s+)(${[...Object.keys(PLURAL_UNITS), ...Object.keys(SINGULAR_UNITS)].join("|")})\\b`, "gi");

/** The amount with "cups" after a number above one and "cup" after one or less. */
const withUnitsByNumber = (amount: string): string =>
  amount.replace(UNIT_IN_AMOUNT, (_whole, number: string, gap: string, unit: string) => `${number}${gap}${unitFor(number, unit)}`);

interface AppliedEdit {
  readonly edit: TextEdit;
  /** The row number for a name line. */
  readonly row: number | undefined;
}

/**
 * Makes the changes of an answer and checks them. The returned recipe is the
 * original with those changes; `findings` names each change that the check
 * refuses and each metric amount that is left.
 */
export const applyConversion = (original: ConvertibleRecipe, answer: ConversionAnswer): Conversion => {
  const findings: string[] = [];
  const changes: string[] = [];
  const ingredients = original.ingredients.map((ingredient) => ({ ...ingredient }));
  const steps = [...original.steps];
  let description = original.description;

  const rowChanges = new Map<number, RowChange>();
  for (const answered of answer.rows) {
    const row = withUnitOutOfAmount(answered);
    const before = original.ingredients[row.index - 1];
    if (before === undefined) findings.push(`I${row.index}: the recipe has no such ingredient row`);
    else if (rowChanges.has(row.index)) findings.push(`I${row.index}: the answer changes this row two times`);
    else if (row.amount !== before.amount.trim() || row.unit !== before.unit.trim()) {
      rowChanges.set(row.index, { ...row, amount: withUnitsByNumber(row.amount), unit: unitFor(row.amount, row.unit) });
    }
  }

  const readLine = (line: string): string | undefined => {
    if (line === "D") return description;
    const position = Number(line.slice(1)) - 1;
    return line.startsWith("S") ? steps[position] : ingredients[position]?.name;
  };
  const writeLine = (line: string, text: string): void => {
    const position = Number(line.slice(1)) - 1;
    const ingredient = ingredients[position];
    if (line === "D") description = text;
    else if (line.startsWith("S")) steps[position] = text;
    else if (ingredient !== undefined) ingredient.name = text;
  };

  const applied: AppliedEdit[] = [];
  for (const edit of answer.edits) {
    if (edit.find === edit.replace) continue;
    const text = readLine(edit.line);
    if (text === undefined) {
      findings.push(`${edit.line}: the recipe has no such line`);
      continue;
    }
    const count = countOf(text, edit.find);
    if (count === 0) {
      findings.push(`${edit.line}: "${edit.find}" is not in the line`);
      continue;
    }
    if (count > 1) {
      findings.push(`${edit.line}: "${edit.find}" is in the line ${count} times; give more of the text around it`);
      continue;
    }
    writeLine(edit.line, tidy(text.replace(edit.find, () => edit.replace)));
    applied.push({ edit, row: edit.line.startsWith("N") ? Number(edit.line.slice(1)) : undefined });
    changes.push(`${edit.line}: "${edit.find}" -> "${edit.replace}"`);
  }

  for (const [index, change] of rowChanges) {
    const ingredient = ingredients[index - 1];
    if (ingredient === undefined) continue;
    ingredient.amount = change.amount;
    ingredient.unit = change.unit;
  }

  // A text edit: the same words, every metric amount answered by an equal US amount, and no US amount lost.
  for (const { edit, row } of applied) {
    const { line, find, replace } = edit;
    const after = readLine(line) ?? "";
    const newRow = row === undefined ? undefined : ingredients[row - 1];
    const rowAmounts = newRow === undefined ? [] : usOf(rowTextOf(newRow));
    const usNow = [...usOf(after), ...rowAmounts];
    const inFind = findMeasurements(find);
    const usInFind = inFind.filter((measurement) => measurement.system === "us");
    const inReplace = usOf(replace);
    // The ingredient that a weight belongs to: the ingredient of a name line, or the words of the edit ("30g of coconut").
    const ingredientWords = row === undefined ? wordsOutsideMeasurements(find) : (original.ingredients[row - 1]?.name ?? "");
    const gramsPerCup = gramsPerCupOf(ingredientWords);
    const refused = new Set<Dimension>();

    if (wordsOutsideMeasurements(find) !== wordsOutsideMeasurements(replace)) {
      findings.push(`${line}: the edit changes words, not only the measurement: "${find}" -> "${replace}"`);
    }
    findings.push(...formFindingsOf(line, replace, usInFind));

    // The amounts of the row that the author wrote in US units and that the row still gives.
    const oldRow = row === undefined ? undefined : original.ingredients[row - 1];
    const oldRowAmounts = oldRow === undefined ? [] : findMeasurements(rowTextOf(oldRow));
    const authorRowAmounts = oldRowAmounts.filter((amount) => amount.system === "us" && rowAmounts.some((kept) => sameAmount(amount, kept)));

    for (const metric of inFind.filter((measurement) => measurement.system === "metric")) {
      if (usNow.some((us) => sameAmount(metric, us))) continue;
      // The name repeated the row of the author in metric units ("1 pound spaghetti (500g)"). The row stays, so nothing is lost.
      if (authorRowAmounts.some((amount) => isAuthorPair(metric, amount, gramsPerCup) !== false)) continue;
      // The author wrote the amount in another kind of unit next to it ("130g (2/3 cup)"), and that amount stays.
      const partner = usInFind.find((us) => us.dimension !== metric.dimension && standTogether(find, metric, us));
      if (partner !== undefined && usNow.some((us) => sameAmount(partner, us))) continue;
      // A weight that the edit or the row gives as a volume, through the cup weight of the ingredient.
      const volumes = metric.dimension === "weight" ? [...inReplace, ...rowAmounts].filter((us) => us.dimension === "volume") : [];
      if (gramsPerCup !== undefined && volumes.some((volume) => volumeFitsWeight(metric, volume, gramsPerCup, row === undefined ? CUP_WEIGHT_ROOM : AUTHOR_CUP_WEIGHT_ROOM))) {
        continue;
      }
      refused.add(metric.dimension);
      if (volumes.length > 0) refused.add("volume");
      findings.push(`${line}: ${exactValuesOf(metric, volumes.length > 0 ? ingredientWords : undefined)}; the answer says "${replace}"`);
    }
    for (const us of inReplace) {
      if (refused.has(us.dimension) || inFind.some((source) => sameAmount(source, us))) continue;
      const fromWeight = inFind.some(
        (source) => source.dimension === "weight" && us.dimension === "volume" && gramsPerCup !== undefined && volumeFitsWeight(source, us, gramsPerCup, CUP_WEIGHT_ROOM),
      );
      if (!fromWeight) findings.push(`${line}: "${us.text}" in "${replace}" is equal to no amount in "${find}"`);
    }
    for (const us of usInFind) {
      if (usNow.some((kept) => sameAmount(us, kept))) continue;
      // The name gave the amount of a metric row in US units ("100 g butter (½ cup)"), and the row is in US units now.
      if (rowAmounts.length > 0 && oldRowAmounts.some((amount) => amount.system === "metric" && isAuthorPair(amount, us, gramsPerCup) === true)) continue;
      findings.push(`${line}: the edit removes the US amount "${us.text}" and leaves no equal amount`);
    }
  }

  // An ingredient row: the new amount is equal to the old one, as a weight or through the cup weight of the ingredient.
  for (const [index, change] of rowChanges) {
    const before = original.ingredients[index - 1];
    const ingredient = ingredients[index - 1];
    if (before === undefined || ingredient === undefined) continue;
    const id = `I${index}`;
    const oldText = rowTextOf(before);
    const newText = rowTextOf(change);
    const sources = findMeasurements(oldText);
    const metric = sources.filter((measurement) => measurement.system === "metric");
    const results = usOf(newText);
    const authorAmounts = usOf(before.name);
    const gramsPerCup = gramsPerCupOf(before.name);
    const isAuthors = (result: Measurement): boolean => authorAmounts.some((amount) => sameAmount(amount, result));
    const viaCupWeight = (source: Measurement, result: Measurement): boolean => {
      if (source.dimension !== "weight" || result.dimension !== "volume") return false;
      // With no cup weight on file, the volume of the author is the only source there is.
      if (gramsPerCup === undefined) return isAuthors(result);
      return volumeFitsWeight(source, result, gramsPerCup, isAuthors(result) ? AUTHOR_CUP_WEIGHT_ROOM : CUP_WEIGHT_ROOM);
    };

    if (wordsOutsideMeasurements(oldText) !== wordsOutsideMeasurements(newText)) {
      findings.push(`${id}: the new row changes words, not only the measurement: "${oldText}" -> "${newText}"`);
    }
    findings.push(...formFindingsOf(id, newText, [...authorAmounts, ...sources.filter((source) => source.system === "us")]));
    if (change.amount.length > INGREDIENT_AMOUNT_MAX_LENGTH) {
      findings.push(`${id}: the amount "${change.amount}" is longer than ${INGREDIENT_AMOUNT_MAX_LENGTH} characters`);
    }
    if (change.unit.length > INGREDIENT_UNIT_MAX_LENGTH) {
      findings.push(`${id}: the unit "${change.unit}" is longer than ${INGREDIENT_UNIT_MAX_LENGTH} characters`);
    }
    if (sources.length === 0) {
      findings.push(`${id}: the row "${oldText}" has no amount that a program can read, and the answer changes it to "${newText}"`);
    }
    for (const source of metric) {
      if (results.some((result) => sameAmount(source, result) || viaCupWeight(source, result))) continue;
      const toVolume = source.dimension === "weight" && results.some((result) => result.dimension === "volume");
      findings.push(
        toVolume && gramsPerCup === undefined
          ? `${id}: "${newText}" is a volume, and there is no cup weight on file for "${before.name}" to check ${exactValuesOf(source)}`
          : `${id}: ${exactValuesOf(source, toVolume ? before.name : undefined)}; the answer says "${newText}"`,
      );
    }
    for (const result of results) {
      const known = sources.some((source) => sameAmount(source, result) || viaCupWeight(source, result));
      // A metric source that has no equal already has its finding above.
      if (known || metric.length > 0) continue;
      findings.push(`${id}: "${result.text}" is equal to no amount in "${oldText}"; a row in US units stays as it is`);
    }

    // The name of an author with both units repeats the row now: "1 3/4 oz dark chocolate (1¾ oz)".
    for (const repeat of usOf(ingredient.name).filter((us) => results.some((result) => sameAmount(result, us)))) {
      const shorter = withoutLoneBracket(ingredient.name, repeat);
      if (shorter === undefined) findings.push(`N${index}: the name repeats the amount of the row: "${repeat.text}"; remove it`);
      else ingredient.name = shorter;
    }

    const weight = metric.find((measurement) => measurement.dimension === "weight");
    const becameVolume = results.length > 0 && results.every((result) => result.dimension === "volume");
    if (weight !== undefined && becameVolume && weight.low >= KEEP_WEIGHT_FROM_GRAMS && !usOf(ingredient.name).some((us) => sameAmount(weight, us))) {
      const withWeight = `${ingredient.name} (${weightTextOf(weight)})`;
      if (withWeight.length <= INGREDIENT_NAME_MAX_LENGTH) ingredient.name = withWeight;
      else findings.push(`N${index}: the name has no room for the weight "(${weightTextOf(weight)})"`);
    }
    changes.push(`${id}: ${oldText} ${before.name} -> ${rowTextOf(ingredient)} ${ingredient.name}`);
  }

  // An edit can turn the bracket of a name into a repeat of a row that the author wrote in US units: "1 1/4 lbs tomatoes (1 1/4 lbs)".
  for (const index of new Set(applied.flatMap(({ row }) => (row === undefined || rowChanges.has(row) ? [] : [row])))) {
    const before = original.ingredients[index - 1];
    const ingredient = ingredients[index - 1];
    if (before === undefined || ingredient === undefined) continue;
    const rowAmounts = usOf(rowTextOf(ingredient));
    const repeatsIn = (name: string): Measurement[] => usOf(name).filter((us) => rowAmounts.some((amount) => sameAmount(amount, us)));
    if (repeatsIn(ingredient.name).length <= repeatsIn(before.name).length) continue;
    for (const repeat of repeatsIn(ingredient.name)) {
      const shorter = withoutLoneBracket(ingredient.name, repeat);
      if (shorter === undefined) {
        findings.push(`N${index}: the name repeats the amount of the row: "${repeat.text}"; remove it`);
        continue;
      }
      changes.push(`N${index}: "(${repeat.text})" removed, the row gives this amount`);
      ingredient.name = shorter;
    }
  }

  for (const line of new Set(applied.map(({ edit }) => edit.line))) {
    const position = Number(line.slice(1)) - 1;
    const before = line === "D" ? original.description : line.startsWith("S") ? original.steps[position] : original.ingredients[position]?.name;
    const repeats = repeatedAmountsOf(readLine(line) ?? "");
    if (repeats.length <= repeatedAmountsOf(before ?? "").length) continue;
    for (const [left, right] of repeats) {
      findings.push(`${line}: the line now gives the same amount two times: "${left.text}", "${right.text}"; remove the second one`);
    }
  }

  const leftIn = (id: string, text: string): void => {
    const left = metricOf(text).map((measurement) => measurement.text);
    if (left.length > 0) findings.push(`${id}: a metric amount is left: ${quoted(left)}`);
    const words = metricWordsOf(text);
    if (words.length > 0) findings.push(`${id}: a metric word is left: ${quoted(words)}`);
  };
  leftIn("T", original.name);
  leftIn("D", description);
  ingredients.forEach((ingredient, position) => {
    leftIn(`I${position + 1}`, rowTextOf(ingredient));
    leftIn(`N${position + 1}`, ingredient.name);
  });
  steps.forEach((step, position) => leftIn(`S${position + 1}`, step));

  return { recipe: { name: original.name, description, ingredients, steps }, findings, changes };
};
