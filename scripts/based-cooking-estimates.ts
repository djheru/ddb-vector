/**
 * Estimates for the based.cooking recipes whose file gives no prep time, no
 * cook time, or no number of servings (`ESTIMATES_BY_SLUG`), and corrections
 * for the values of a file that the text of the same recipe contradicts
 * (`CORRECTIONS_BY_SLUG`, at the end of this file).
 *
 * The store writes 0 minutes and 1 serving for a recipe that has no value, and
 * the site then shows that number as a fact. A person read each recipe and
 * wrote an estimate for each value that its file does not give. Each key is a
 * file name. A value of the file always comes first: the converter uses an
 * estimate only for a value that the file does not give, and it gives a
 * warning for an estimate that it does not use.
 *
 * The rules of the estimates:
 * - `prepTimeMinutes` is the work before and between the cooking, plus each
 *   wait that the dish needs before it is ready (rise, marinade, soak,
 *   fermentation, cooling before the next step). The other recipes of
 *   `scripts/data/catalog.json` count a wait in the same way.
 * - `cookTimeMinutes` is the time on the heat. A dish with no heat has 0.
 * - `servings` comes from the quantities. For bread, biscuits, cookies, and
 *   sweets it is the number of pieces or slices. For a sauce, a spread, a
 *   preserve, or a spice mix it is the number of portions in the batch. A
 *   recipe with no quantities has the number that is usual for such a dish.
 * - A file can give a value in words that the converter cannot read ("Prep
 *   time: 20", "Servings: 10 breads", "30 min (plus one hour rising)"). The
 *   estimate then uses that value.
 * - The API accepts at most 10080 minutes (7 days). An entry with that value
 *   needs more time, and a comment says how much.
 */

/** The values that a recipe file can lack. */
export interface RecipeEstimate {
  readonly prepTimeMinutes?: number;
  readonly cookTimeMinutes?: number;
  readonly servings?: number;
}

export type EstimatedField = keyof RecipeEstimate;

/** The order in which the converter and its report name the estimated values. */
export const ESTIMATED_FIELDS = [
  "prepTimeMinutes",
  "cookTimeMinutes",
  "servings",
] as const satisfies readonly EstimatedField[];

export const ESTIMATES_BY_SLUG: Readonly<Record<string, RecipeEstimate>> = {
  aelplermagronen: { prepTimeMinutes: 15 },
  "aglio-e-olio": { prepTimeMinutes: 5 },
  aljotta: { prepTimeMinutes: 20, cookTimeMinutes: 120, servings: 4 },
  "almeirim-stone-soup": { prepTimeMinutes: 20, cookTimeMinutes: 120, servings: 6 },
  "asian-style-chicken-sticky-sauce": { prepTimeMinutes: 20, cookTimeMinutes: 15, servings: 3 },
  "aussie-snags": { servings: 8 },
  ayran: { prepTimeMinutes: 5, cookTimeMinutes: 0, servings: 2 },
  "babas-feta-pasta": { servings: 3 },
  "baby-back-ribs": { prepTimeMinutes: 45, cookTimeMinutes: 360, servings: 4 },
  "baked-mostaccioli": { servings: 8 },
  "baked-salmon": { servings: 4 },
  "baked-trout": { prepTimeMinutes: 10, cookTimeMinutes: 15, servings: 4 },
  "banana-bread": { prepTimeMinutes: 15, cookTimeMinutes: 60, servings: 10 },
  "banana-muffins-with-chocolate": { servings: 12 },
  "basic-meatballs": { prepTimeMinutes: 20 },
  "basic-waffles": { servings: 12 },
  "batter-pudding": { prepTimeMinutes: 15, cookTimeMinutes: 60, servings: 8 },
  "bean-salad": { cookTimeMinutes: 0 },
  "beef-goulash": { servings: 3 },
  // The marinade stays one night.
  "beef-jerky": { prepTimeMinutes: 500, cookTimeMinutes: 420, servings: 4 },
  "beef-stew": { prepTimeMinutes: 20, cookTimeMinutes: 150, servings: 6 },
  beijinho: { prepTimeMinutes: 90 },
  "belgian-pear-syrup": { servings: 16 },
  "bolinhos-de-coco": { servings: 20 },
  "bolo-do-caco": { servings: 10 },
  "bolognese-sauce": { servings: 8 },
  bread: { prepTimeMinutes: 200, cookTimeMinutes: 30, servings: 12 },
  "bread-pudding": { prepTimeMinutes: 75, cookTimeMinutes: 55, servings: 8 },
  "breton-crepes": { prepTimeMinutes: 70, cookTimeMinutes: 35, servings: 6 },
  brigadeiro: { prepTimeMinutes: 5, cookTimeMinutes: 15, servings: 15 },
  "broiled-trevally": { prepTimeMinutes: 20, cookTimeMinutes: 30, servings: 4 },
  "broiled-venison-steaks": { prepTimeMinutes: 10, cookTimeMinutes: 15, servings: 4 },
  "burger-dressing": { servings: 4 },
  "butter-based-biscuit": { servings: 12 },
  "butter-biscuits": { prepTimeMinutes: 30, cookTimeMinutes: 25, servings: 24 },
  "caesar-salad": { prepTimeMinutes: 10, cookTimeMinutes: 0, servings: 4 },
  carbonade: { prepTimeMinutes: 20 },
  ceviche: { cookTimeMinutes: 0, servings: 4 },
  cheese: { prepTimeMinutes: 300, cookTimeMinutes: 10, servings: 6 },
  "cheesy-meatballs": { prepTimeMinutes: 20, cookTimeMinutes: 25, servings: 3 },
  chicharrones: { prepTimeMinutes: 15, cookTimeMinutes: 50, servings: 6 },
  "chicken-biscuit-potpie": { prepTimeMinutes: 10, cookTimeMinutes: 30, servings: 4 },
  "chicken-parmesan": { prepTimeMinutes: 20, cookTimeMinutes: 20, servings: 4 },
  "chicken-soup": { servings: 4 },
  "chicken-stock-bone-broth": { prepTimeMinutes: 10, cookTimeMinutes: 60, servings: 8 },
  "chicken-tacos": { prepTimeMinutes: 15, cookTimeMinutes: 480, servings: 6 },
  "chicken-tenders-airfried": { servings: 4 },
  "chicken-tomato-spinach-curry": { prepTimeMinutes: 15, cookTimeMinutes: 30, servings: 4 },
  // The marinade stays one night.
  "chicken-wings": { prepTimeMinutes: 485, cookTimeMinutes: 70, servings: 4 },
  "chili-con-carne": { prepTimeMinutes: 20, cookTimeMinutes: 80, servings: 6 },
  "chorizo-and-chickpea-soup": { prepTimeMinutes: 10, servings: 2 },
  "cinnamon-biscuits": { servings: 10 },
  "cinnamon-waffles": { servings: 24 },
  "clam-chowder": { servings: 4 },
  "classic-bechamel-sauce": { servings: 8 },
  // The marinade stays 8 hours.
  "cochinita-pibil": { prepTimeMinutes: 510 },
  "cocoanut-pudding": { prepTimeMinutes: 40, cookTimeMinutes: 30, servings: 6 },
  "coconut-oil-coffee": { prepTimeMinutes: 5, cookTimeMinutes: 0 },
  "corn-polenta": { cookTimeMinutes: 60 },
  "corn-salsa": { cookTimeMinutes: 0, servings: 8 },
  "country-skillet": { prepTimeMinutes: 10, cookTimeMinutes: 45, servings: 2 },
  "cream-cheese": { prepTimeMinutes: 120, cookTimeMinutes: 15, servings: 16 },
  "creamy-mashed-potatoes": { prepTimeMinutes: 15, cookTimeMinutes: 30, servings: 6 },
  croutons: { prepTimeMinutes: 5, cookTimeMinutes: 15, servings: 4 },
  "danish-pancake": { prepTimeMinutes: 5, cookTimeMinutes: 40, servings: 6 },
  "demi-glace": { prepTimeMinutes: 5, cookTimeMinutes: 40, servings: 8 },
  "dried-tomato-plum-spread": { prepTimeMinutes: 10, cookTimeMinutes: 0, servings: 8 },
  "drunken-beans": { prepTimeMinutes: 10, cookTimeMinutes: 90, servings: 4 },
  "dulce-de-leche": { servings: 18 },
  eggs: { prepTimeMinutes: 2, cookTimeMinutes: 8, servings: 2 },
  "fajita-seasoning": { prepTimeMinutes: 5, cookTimeMinutes: 0, servings: 4 },
  "fennel-beans-and-kale-soup": { servings: 6 },
  "fish-curry": { prepTimeMinutes: 15 },
  flammkuchen: { prepTimeMinutes: 20, cookTimeMinutes: 15 },
  francesinha: { prepTimeMinutes: 20, cookTimeMinutes: 30, servings: 2 },
  "french-crepes": { prepTimeMinutes: 10, cookTimeMinutes: 40, servings: 6 },
  "french-mustard-sauce-porkchops": { prepTimeMinutes: 10, cookTimeMinutes: 30 },
  "fried-anglerfish-fillet": { prepTimeMinutes: 20, cookTimeMinutes: 15, servings: 2 },
  "fried-potatoes": { prepTimeMinutes: 10, cookTimeMinutes: 25, servings: 4 },
  "full-english-breakfast": { prepTimeMinutes: 10 },
  "galinha-caipira": { servings: 5 },
  "garam-masala": { prepTimeMinutes: 15, cookTimeMinutes: 5, servings: 12 },
  "garlic-toast": { servings: 4 },
  gluehwein: { prepTimeMinutes: 5, cookTimeMinutes: 15 },
  gnocchi: { prepTimeMinutes: 40, cookTimeMinutes: 40, servings: 4 },
  "gooseberry-pudding": { prepTimeMinutes: 60, cookTimeMinutes: 45, servings: 6 },
  // The freezer needs about 15 hours.
  granita: { prepTimeMinutes: 930, cookTimeMinutes: 10 },
  "greek-easter-cookies": { servings: 60 },
  "greek-salad": { cookTimeMinutes: 0 },
  // The milk stays warm for 12 hours, then the yogurt drains.
  "greek-yogurt": { prepTimeMinutes: 850, cookTimeMinutes: 10, servings: 4 },
  grostoli: { servings: 16 },
  guacamole: { prepTimeMinutes: 10, cookTimeMinutes: 0, servings: 4 },
  guobaorou: { prepTimeMinutes: 45 },
  "hamburger-patties-all-beef": { prepTimeMinutes: 5, cookTimeMinutes: 10, servings: 4 },
  "hangover-eggs": { prepTimeMinutes: 5, cookTimeMinutes: 10, servings: 1 },
  "hearty-breakfast-oatmeal": { servings: 1 },
  "hellfire-steak": { prepTimeMinutes: 5, cookTimeMinutes: 15, servings: 1 },
  "herbs-pizza": { prepTimeMinutes: 50 },
  "homemade-ice-cream": { cookTimeMinutes: 0 },
  "honey-garlic-chicken": { prepTimeMinutes: 10, cookTimeMinutes: 40 },
  "honey-vanilla-ice-cream": { prepTimeMinutes: 125, cookTimeMinutes: 0 },
  hummus: { prepTimeMinutes: 20, cookTimeMinutes: 20, servings: 6 },
  "italian-bread": { servings: 16 },
  jam: { servings: 60 },
  ketchup: { prepTimeMinutes: 20, cookTimeMinutes: 80, servings: 50 },
  kettlecorn: { servings: 2 },
  // The two fermentations need 13 to 28 days. The value is the maximum of the API.
  kombucha: { prepTimeMinutes: 10080, cookTimeMinutes: 10, servings: 16 },
  kvass: { cookTimeMinutes: 10, servings: 4 },
  lavacake: { servings: 4 },
  "lemon-and-oregano-chicken-traybake": { prepTimeMinutes: 30 },
  "lemon-juice-salad-dressing": { prepTimeMinutes: 5, cookTimeMinutes: 0, servings: 2 },
  "lemon-pudding": { prepTimeMinutes: 40, cookTimeMinutes: 30, servings: 6 },
  limoncello: { cookTimeMinutes: 10 },
  limoncini: { prepTimeMinutes: 180 },
  "lithuanian-cold-borscht": { servings: 4 },
  liverpate: { prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 8 },
  "loaded-mexican-rice": { prepTimeMinutes: 5, cookTimeMinutes: 30, servings: 4 },
  "lobster-bisque": { prepTimeMinutes: 20, servings: 6 },
  manhattan: { cookTimeMinutes: 0 },
  "maque-choux": { prepTimeMinutes: 20, cookTimeMinutes: 45, servings: 4 },
  "matcha-cookies": { prepTimeMinutes: 60, cookTimeMinutes: 20, servings: 16 },
  "mayonnaise-or-aioli": { servings: 20 },
  mazurek: { prepTimeMinutes: 120, cookTimeMinutes: 20, servings: 16 },
  "medieval-beef-soup": { prepTimeMinutes: 20, cookTimeMinutes: 150, servings: 6 },
  "merchants-buckwheat": { prepTimeMinutes: 10, cookTimeMinutes: 40, servings: 3 },
  "milus-fast-kvass": { servings: 16 },
  "miso-ginger-pork": { prepTimeMinutes: 20, cookTimeMinutes: 30, servings: 4 },
  "miso-soup": { prepTimeMinutes: 5, cookTimeMinutes: 10, servings: 4 },
  "no-knead-bread": { servings: 8 },
  "no-knead-pizza-dough": { servings: 2 },
  "oat-milk": { cookTimeMinutes: 0, servings: 4 },
  oats: { prepTimeMinutes: 2, cookTimeMinutes: 10, servings: 1 },
  okroshka: { prepTimeMinutes: 25, cookTimeMinutes: 20, servings: 6 },
  omelet: { servings: 4 },
  "orange-jam": { prepTimeMinutes: 20, cookTimeMinutes: 40, servings: 24 },
  "orange-pudding": { prepTimeMinutes: 40, cookTimeMinutes: 30, servings: 6 },
  "original-gatorade": { cookTimeMinutes: 0, servings: 2 },
  "oven-asado": { servings: 4 },
  "pan-pizza": { servings: 2 },
  "pan-seared-chicken": { prepTimeMinutes: 10, cookTimeMinutes: 12, servings: 2 },
  "paneer-tikka-masala": { prepTimeMinutes: 75, cookTimeMinutes: 45, servings: 3 },
  "parmesan-potatoes": { prepTimeMinutes: 10, cookTimeMinutes: 20, servings: 2 },
  "party-mimosa": { prepTimeMinutes: 5, cookTimeMinutes: 0, servings: 12 },
  pasta: { prepTimeMinutes: 2, cookTimeMinutes: 20, servings: 4 },
  "pasta-arrabbiata": { servings: 5 },
  "pasta-navy-style": { prepTimeMinutes: 10, cookTimeMinutes: 30, servings: 3 },
  "pasta-sauce": { prepTimeMinutes: 5, cookTimeMinutes: 20, servings: 4 },
  "peanut-butter": { prepTimeMinutes: 15, cookTimeMinutes: 12, servings: 16 },
  "pickled-onions": { servings: 8 },
  pilaf: { prepTimeMinutes: 25, cookTimeMinutes: 135, servings: 10 },
  "pizza-dough": { prepTimeMinutes: 40, cookTimeMinutes: 0, servings: 4 },
  "pizza-sauce": { servings: 4 },
  "plum-pudding": { prepTimeMinutes: 60, cookTimeMinutes: 360, servings: 16 },
  popcorn: { prepTimeMinutes: 2, cookTimeMinutes: 5, servings: 3 },
  "pork-based-chili-con-carne": { servings: 6 },
  "portuguese-steak-with-beer-sauce": { prepTimeMinutes: 10, cookTimeMinutes: 25, servings: 4 },
  "potato-and-eggplant-curry": { prepTimeMinutes: 15, cookTimeMinutes: 45, servings: 3 },
  "potato-soup": { prepTimeMinutes: 15, cookTimeMinutes: 80, servings: 8 },
  "pozharskiye-cutlets": { prepTimeMinutes: 40, cookTimeMinutes: 20, servings: 4 },
  pretzels: { prepTimeMinutes: 160, servings: 4 },
  "pulled-rabbit": { prepTimeMinutes: 80, cookTimeMinutes: 90, servings: 6 },
  "pulpo-gallega": { servings: 6 },
  "pumpkin-loaves": { servings: 16 },
  quarkbaellchen: { prepTimeMinutes: 10, cookTimeMinutes: 25, servings: 10 },
  quesadilla: { prepTimeMinutes: 5, cookTimeMinutes: 6 },
  quickbreakfastspaghetti: { prepTimeMinutes: 3, cookTimeMinutes: 12, servings: 1 },
  "rabbit-onions": { prepTimeMinutes: 25, cookTimeMinutes: 55, servings: 6 },
  ragu: { prepTimeMinutes: 15, cookTimeMinutes: 65, servings: 6 },
  "red-sauce": { cookTimeMinutes: 240 },
  "refried-beans": { prepTimeMinutes: 5, cookTimeMinutes: 20, servings: 4 },
  rice: { prepTimeMinutes: 2, cookTimeMinutes: 25, servings: 4 },
  "rice-pudding": { prepTimeMinutes: 60, cookTimeMinutes: 70, servings: 8 },
  ricotta: { prepTimeMinutes: 35, cookTimeMinutes: 20, servings: 4 },
  risengroed: { prepTimeMinutes: 5 },
  "roasted-chicken-breast": { prepTimeMinutes: 40, cookTimeMinutes: 20, servings: 2 },
  "salsa-verde": { prepTimeMinutes: 10, cookTimeMinutes: 18, servings: 8 },
  "sand-tarts": { servings: 60 },
  // The fermentation needs 14 days or more. The value is the maximum of the API.
  sauerkraut: { prepTimeMinutes: 10080, cookTimeMinutes: 0, servings: 12 },
  "sausage-rolls": { servings: 8 },
  "savory-squash": { servings: 4 },
  "scandinavian-coffee-cake": { servings: 12 },
  "seafood-pasta": { cookTimeMinutes: 20, servings: 2 },
  "shortcrust-pastry": { cookTimeMinutes: 0 },
  "shrimp-and-chicken-jambalaya": { servings: 3 },
  "shrimp-fettuccine-alfredo": { cookTimeMinutes: 20 },
  "simple-chicken-curry": { prepTimeMinutes: 15, cookTimeMinutes: 45 },
  "simple-sauce": { prepTimeMinutes: 2, cookTimeMinutes: 0, servings: 4 },
  // The marinade stays one night.
  "slow-cooked-lamb-with-lemon": { prepTimeMinutes: 500, cookTimeMinutes: 165, servings: 4 },
  "smoked-turkey": { servings: 10 },
  "sourdough-bread-with-seeds-and-grains": { servings: 16 },
  // The dough proves for 4 to 5 hours, then stays cold for 12 to 24 hours.
  "sourdough-loaf": { prepTimeMinutes: 1100, cookTimeMinutes: 45, servings: 10 },
  "sourdough-potato-bread": { servings: 10 },
  // The starter needs 4 days.
  "sourdough-starter": { prepTimeMinutes: 5760, cookTimeMinutes: 0, servings: 4 },
  "southern-biscuits": { prepTimeMinutes: 15, cookTimeMinutes: 15, servings: 8 },
  "spatchcock-chicken": { prepTimeMinutes: 20, cookTimeMinutes: 35, servings: 8 },
  "spiced-apple-pancakes": { servings: 2 },
  "spicy-mayo": { cookTimeMinutes: 0, servings: 8 },
  "steak-tartare": { cookTimeMinutes: 0 },
  "stir-fried-chicken-with-an-orange-sauce": { prepTimeMinutes: 15, cookTimeMinutes: 25, servings: 4 },
  "stracciatella-soup": { cookTimeMinutes: 8 },
  "strawberry-compote": { servings: 16 },
  stroganoff: { prepTimeMinutes: 15, cookTimeMinutes: 25, servings: 4 },
  "stuffed-round-squash": { cookTimeMinutes: 50 },
  "sunday-milkshake": { prepTimeMinutes: 5, cookTimeMinutes: 0, servings: 4 },
  "sweet-potato-fries": { prepTimeMinutes: 10, cookTimeMinutes: 35, servings: 2 },
  "taco-meat": { prepTimeMinutes: 5, cookTimeMinutes: 30, servings: 4 },
  tiramisu: { cookTimeMinutes: 0 },
  "tofu-stir-fry": { prepTimeMinutes: 15 },
  "tomato-and-grilled-paprika-soup": { prepTimeMinutes: 20 },
  torrijas: { servings: 8 },
  "torta-frita-criolla": { prepTimeMinutes: 130 },
  tortellini: { prepTimeMinutes: 2, cookTimeMinutes: 12, servings: 2 },
  "tuna-salad": { cookTimeMinutes: 0 },
  "tuna-sub": { prepTimeMinutes: 10, cookTimeMinutes: 2, servings: 1 },
  "tunisian-tajine": { servings: 4 },
  "two-ingredient-pancakes": { cookTimeMinutes: 10 },
  "wholemeal-wheat-flour-pizza-dough": { cookTimeMinutes: 0 },
  "yibin-burning-noodles": { prepTimeMinutes: 15, cookTimeMinutes: 20, servings: 1 },
  // The milk stays warm for 12 hours.
  yogurt: { prepTimeMinutes: 730, cookTimeMinutes: 10, servings: 4 },
  zaatar: { prepTimeMinutes: 20, cookTimeMinutes: 5, servings: 48 },
  zopf: { prepTimeMinutes: 90, servings: 20 },
};

/** A value that a file gives, and the value that replaces it. */
export interface Correction {
  /** The value that the converter reads from the file. The correction applies to this value only. */
  readonly from: number;
  /** The value that the recipe gets. */
  readonly to: number;
}

export type RecipeCorrection = { readonly [Field in EstimatedField]?: Correction };

/**
 * Corrections for a prep time, a cook time, or a number of servings that a
 * file gives and that the text of the same recipe contradicts. A person read
 * each recipe. Each key is a file name, and each comment gives the reason.
 *
 * The rules are the rules of the estimates. An entry exists only when the
 * difference is clear:
 * - The steps name a wait of 30 minutes or more that the prep time leaves out
 *   (rise, marinade, soak, fermentation, time in the refrigerator). "At least
 *   2 hours" counts as 2 hours. "1 to 2 hours" counts as 2 hours, as the
 *   converter reads a range.
 * - The steps name cook times that differ from the cook time by about 30
 *   minutes or more, or the cook time is a wait with no heat.
 * - The value is not possible for the dish (a prep time of 0 or 1 minute,
 *   10 hours for waffles).
 * - The number of servings is 1 for a dish that gives some portions, or it
 *   counts loaves where the estimates count slices.
 *
 * A correction applies only while the file gives the value in `from`. When the
 * file changes, the converter keeps the new value of the file and gives a
 * warning. Then read the recipe again, and change or remove the entry.
 */
export const CORRECTIONS_BY_SLUG: Readonly<Record<string, RecipeCorrection>> = {
  // The peppers bake for 1 h 30 min, then for 45 minutes with the filling.
  "ardei-umpluti": { cookTimeMinutes: { from: 40, to: 135 } },
  // The salad stays in the refrigerator for 1 hour or more.
  "bean-salad": { prepTimeMinutes: { from: 10, to: 70 } },
  // The mix stays in the refrigerator for 8 to 12 hours.
  "bloody-mary-mix": { prepTimeMinutes: { from: 5, to: 485 } },
  // The dough ferments for 3 days.
  "bolo-do-caco": { prepTimeMinutes: { from: 60, to: 4380 } },
  // The marinade needs 1 hour.
  "butter-chicken-masala": { prepTimeMinutes: { from: 30, to: 90 } },
  // The fish stays in the lime juice for 1 hour or more.
  ceviche: { prepTimeMinutes: { from: 10, to: 70 } },
  // The dough rises for 1 to 2 hours, then for 1 hour. 1.5 kg of flour gives two large loaves, about 24 slices.
  "challah-bread": { prepTimeMinutes: { from: 20, to: 200 }, servings: { from: 2, to: 24 } },
  // The marinade needs 1 hour or more.
  "chicken-satay": { prepTimeMinutes: { from: 10, to: 70 } },
  // The file says 2 hours. The work is to cut the vegetables and to fold four tortillas.
  chimichanga: { prepTimeMinutes: { from: 120, to: 20 } },
  // The browned butter stays in the refrigerator for 30 to 45 minutes.
  "cinnamon-biscuits": { prepTimeMinutes: { from: 20, to: 65 } },
  // The file says 10 hours. A waffle iron bakes one batch in about 3 minutes.
  "cinnamon-waffles": { cookTimeMinutes: { from: 600, to: 20 } },
  // The file says 0 minutes.
  "classic-bechamel-sauce": { prepTimeMinutes: { from: 0, to: 5 } },
  // The file gives the cook time (1 hour) as the prep time. The work is to stir the flour into the water.
  "corn-polenta": { prepTimeMinutes: { from: 60, to: 5 } },
  // The salsa stays in the refrigerator for 1 hour or more.
  "corn-salsa": { prepTimeMinutes: { from: 10, to: 70 } },
  // The mix rests for 30 minutes, cooks for 55 minutes, and stays in the refrigerator for 2 hours or more.
  "creme-brulee": { prepTimeMinutes: { from: 20, to: 170 }, cookTimeMinutes: { from: 30, to: 55 } },
  // The beans soak for 24 hours before the first step.
  "dou-sha-bao": { prepTimeMinutes: { from: 120, to: 1560 } },
  // The marinade needs 2 hours or more.
  fajitas: { prepTimeMinutes: { from: 20, to: 140 } },
  // The beans cook for 45 minutes, then for 1 h 30 min with the pork.
  "frijol-con-puerco": { cookTimeMinutes: { from: 60, to: 135 } },
  // The file says "1-4". One bottle of wine and 300 ml of juice give 4 mugs.
  gluehwein: { servings: { from: 1, to: 4 } },
  // The ice cream stays in the freezer for 5 to 6 hours.
  "homemade-ice-cream": { prepTimeMinutes: { from: 10, to: 370 } },
  // The fermentation needs 1 week. The value is the maximum of the API.
  kvass: { prepTimeMinutes: { from: 30, to: 10080 } },
  // The lentils soak for one night.
  lentejas: { prepTimeMinutes: { from: 5, to: 485 } },
  // The infusion needs 20 days. The value is the maximum of the API.
  limoncello: { prepTimeMinutes: { from: 10, to: 10080 } },
  // The file says 2 to 3 minutes. The beets, the potatoes, and the eggs boil for about 45 minutes.
  "lithuanian-cold-borscht": { cookTimeMinutes: { from: 3, to: 45 } },
  // The bread soaks for 2 h 20 min. The kvass ferments for 24 hours, stays in bottles for 12 hours, and cools for 1 day.
  "milus-fast-kvass": { prepTimeMinutes: { from: 30, to: 3770 } },
  // The dough rests for 2 to 3 hours.
  "naan-bread": { prepTimeMinutes: { from: 90, to: 195 } },
  // The file gives the rise (7 hours or more) as the cook time. This recipe does not cook the dough.
  "no-knead-pizza-dough": { prepTimeMinutes: { from: 5, to: 425 }, cookTimeMinutes: { from: 1440, to: 0 } },
  // The oats soak for 12 hours or more.
  "overnight-oats": { prepTimeMinutes: { from: 1, to: 730 } },
  // The file says 8 hours, the time of the dough, which is another recipe. The pizza bakes for 15 to 20 minutes.
  "pan-pizza": { cookTimeMinutes: { from: 480, to: 20 } },
  // The file says 315 minutes. The steps cook for about 25 minutes.
  "panang-style-beef-curry": { cookTimeMinutes: { from: 315, to: 25 } },
  // The salad stays in the refrigerator for 1 hour or more.
  "perfect-potato-salad": { prepTimeMinutes: { from: 15, to: 75 } },
  // The onions stay in the refrigerator for some hours.
  "pickled-onions": { prepTimeMinutes: { from: 10, to: 190 } },
  // The octopus rests in the water for 20 minutes, and then it cools.
  "pulpo-gallega": { prepTimeMinutes: { from: 5, to: 45 } },
  // The file says 60 minutes. Each of the two flatbreads bakes for about 10 minutes.
  "pumpkin-flatbread": { cookTimeMinutes: { from: 60, to: 20 } },
  // The dough rests for 15 to 30 minutes.
  ravioli: { prepTimeMinutes: { from: 30, to: 60 } },
  // The patties stay in the refrigerator for 30 minutes.
  "sardine-cakes": { prepTimeMinutes: { from: 10, to: 40 } },
  // The file gives the two rises (2 hours, then 45 minutes) as the cook time. The cake bakes for 25 to 30 minutes.
  "scandinavian-coffee-cake": { prepTimeMinutes: { from: 15, to: 180 }, cookTimeMinutes: { from: 180, to: 30 } },
  // The dough stays in the refrigerator for 15 to 30 minutes.
  "shortcrust-pastry": { prepTimeMinutes: { from: 30, to: 60 } },
  // The eggs rest for 3 days or more.
  soleier: { prepTimeMinutes: { from: 10, to: 4350 } },
  // The grains soak for 13 to 16 hours, and the dough rests for 5 hours.
  "sourdough-bread-with-seeds-and-grains": { prepTimeMinutes: { from: 15, to: 1275 } },
  // The dough rests for 5 hours.
  "sourdough-potato-bread": { prepTimeMinutes: { from: 15, to: 315 } },
  // The file gives the total (50 minutes) as the prep time. The rice and the vegetables cook during the work.
  "stuffed-round-squash": { prepTimeMinutes: { from: 50, to: 15 } },
  // The file gives the soak of the wheat (30 minutes) as the cook time. The salad needs no heat.
  tabouleh: { prepTimeMinutes: { from: 15, to: 45 }, cookTimeMinutes: { from: 30, to: 0 } },
  // The tiramisù stays in the refrigerator for 3 hours.
  tiramisu: { prepTimeMinutes: { from: 20, to: 200 } },
  // The file says 1 minute. The milk heats and cools, and a person cuts, soaks, and coats the bread.
  torrijas: { prepTimeMinutes: { from: 1, to: 20 } },
};
