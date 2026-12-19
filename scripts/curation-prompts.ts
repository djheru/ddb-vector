/**
 * The three model calls of the quality pass: what the model is told, the tool
 * that carries its answer, and the message for one recipe.
 *
 * `scripts/curation.ts` holds the kinds and the cuisines. The schemas and the
 * lists in the prompts are built from them, so a new kind needs its definition
 * in a prompt here and nothing else (a test fails when the definition is absent).
 */
import {
  DESCRIPTION_MAX_LENGTH,
  DESCRIPTION_MIN_LENGTH,
  INGREDIENT_AMOUNT_MAX_LENGTH,
  INGREDIENT_AMOUNT_MIN_LENGTH,
  INGREDIENT_NAME_MAX_LENGTH,
  INGREDIENT_NAME_MIN_LENGTH,
  INGREDIENT_UNIT_MAX_LENGTH,
  INGREDIENT_UNIT_MIN_LENGTH,
  INGREDIENTS_MAX_ITEMS,
  INGREDIENTS_MIN_ITEMS,
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  SERVINGS_MAX,
  SERVINGS_MIN,
  STEP_MAX_LENGTH,
  STEP_MIN_LENGTH,
  STEPS_MAX_ITEMS,
  STEPS_MIN_ITEMS,
  TIME_MINUTES_MAX,
  TIME_MINUTES_MIN,
} from "../functions/shared/types";
import {
  CHANGE_KINDS,
  CHECK_PROBLEM_KINDS,
  CHECK_VERDICTS,
  CUISINE_GROUPS,
  DEFECT_KINDS,
  EXCLUDED_ROLES,
  EXCLUSION_CATEGORIES,
  mechanicalFacts,
  SEVERITIES,
  TARGET_CUISINES,
} from "./curation";
import type { CatalogRecipe, Decision, RevisedRecipe, Revision } from "./curation";
import type { JsonSchema, ToolDefinition } from "./curation-model";

// ---------------------------------------------------------------------------
// Text that more than one prompt uses
// ---------------------------------------------------------------------------

const DATA_CONVENTIONS = `Each ingredient line has an amount, a unit, and a name, and the site shows them in that order. Three conventions are correct:
- amount "as" with unit "needed": the source gave no amount.
- amount "to" with unit "taste".
- unit "pieces": a counted item. "2 pieces onions" is two onions.`;

const EXCLUSION_RULES = `The owner of the site does not publish three groups of ingredients:
- pork: every pork product except bacon. Ham, prosciutto, pancetta, guanciale, pork sausage, chorizo, salami, lard, and every cut of pork are excluded. Bacon in any form is allowed (rashers, lardons, bacon bits, bacon fat). A sausage of unstated meat counts as pork.
- seafood: every fish and shellfish except shrimp (prawns), salmon, tuna, tilapia, trout, lobster, crab, and scallops. Cod, haddock, anchovies, sardines, squid, octopus, mussels, clams, oysters, and an unnamed "white fish" are excluded.
- offal: organ meats (liver, kidney, heart, gizzards, sweetbreads), tripe, chitterlings, brains, feet, and ears, and foods made from them (liver pâté, haggis). Beef tongue and oxtail are allowed.
Stock, broth, and gelatin are not excluded.`;

const QUOTING_RULE =
  "When you quote words of the recipe, put them in single quotes ('until pliable'). Do not write a double quote inside any text of the answer.";

const TRACE_EXAMPLES =
  "fish sauce, oyster sauce, Worcestershire sauce, anchovy paste, dashi, bonito flakes, or one or two anchovy fillets that dissolve into a sauce";

const RECIPE_FIELD_LIMITS = `Limits of the site:
- name: ${NAME_MIN_LENGTH} to ${NAME_MAX_LENGTH} characters.
- description: ${DESCRIPTION_MIN_LENGTH} to ${DESCRIPTION_MAX_LENGTH} characters.
- ingredients: ${INGREDIENTS_MIN_ITEMS} to ${INGREDIENTS_MAX_ITEMS} lines. amount: ${INGREDIENT_AMOUNT_MIN_LENGTH} to ${INGREDIENT_AMOUNT_MAX_LENGTH} characters. unit: ${INGREDIENT_UNIT_MIN_LENGTH} to ${INGREDIENT_UNIT_MAX_LENGTH} characters. name: ${INGREDIENT_NAME_MIN_LENGTH} to ${INGREDIENT_NAME_MAX_LENGTH} characters.
- steps: ${STEPS_MIN_ITEMS} to ${STEPS_MAX_ITEMS}, each ${STEP_MIN_LENGTH} to ${STEP_MAX_LENGTH} characters.
- prepTimeMinutes and cookTimeMinutes: whole numbers from ${TIME_MINUTES_MIN} to ${TIME_MINUTES_MAX}. servings: a whole number from ${SERVINGS_MIN} to ${SERVINGS_MAX}.`;

const bulletList = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join("\n");

/**
 * An object of a tool schema: closed, with every property required. The model
 * then has one shape to write, and the guards in `scripts/curation.ts` read that shape.
 */
const objectOf = (properties: Record<string, JsonSchema>, description?: string): JsonSchema => ({
  type: "object",
  ...(description !== undefined && { description }),
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const listOf = (items: JsonSchema, description?: string): JsonSchema => ({
  type: "array",
  ...(description !== undefined && { description }),
  items,
});
const text = (description?: string): JsonSchema => ({ type: "string", ...(description !== undefined && { description }) });
const oneOf = (values: readonly string[]): JsonSchema => ({ type: "string", enum: [...values] });
const BOOLEAN: JsonSchema = { type: "boolean" };
const INTEGER: JsonSchema = { type: "integer" };

const CUISINE_LINES = bulletList([
  ...Object.entries(CUISINE_GROUPS).map(([group, cuisines]) =>
    cuisines.length === 1 && cuisines[0] === group ? group : `${group}: ${cuisines.join(", ")}`,
  ),
  "international: a dish with no home cuisine, or one that every kitchen makes (a smoothie, plain rice, a fruit salad)",
]);

// ---------------------------------------------------------------------------
// 1. Assess
// ---------------------------------------------------------------------------

export const ASSESSMENT_SYSTEM = `You review recipes for a home-cooking site. The catalog has about 500 recipes from two sources: the owner's own collection, and an import from a community site whose recipes vary from careful to a few scribbled lines. The owner wants to remove the recipes that cannot be saved and to repair the rest. Your report on one recipe decides which of the two happens to it, and an editor who works after you repairs only what you list. So report what is really wrong, say where it is, and do not pad the list: a recipe with nothing wrong gets an empty list of defects.

Read the recipe as a home cook of ordinary skill who wants to make this dish tonight and has only this text.

## How the data looks

${DATA_CONVENTIONS}
Do not report these conventions as defects.

The import split some lines badly, for example amount "Juice", unit "of", name "2-3 limes". Report such a line as ingredient_format.

A person added the prep time, cook time, or servings of some recipes later as an estimate. Report them only when the text of the recipe contradicts them.

## How to work

The answer starts with a notes field. Fill it before you list anything:
1. Go through the ingredient lines. For each line: does it have an amount, and which step uses it?
2. Go through the steps. For each step: does it use something that the list lacks? Does it give the heat, the time, or the sign of doneness that a cook needs at that point? A step that uses the oven needs a temperature.
3. Compare the numbers: the amounts in the steps with the list, and the times and the servings with the work.
Write short notes, not full sentences. Then report the defects that the notes show.

A short method is not a defect when each step says what a cook needs. "Whisk the eggs, cream, and milk" is complete. "Blind bake for 15 minutes" is not: it has no temperature.

## Defects

Give each defect a kind, a severity, and one sentence of detail that names the step or the ingredient. Report one problem under one kind only.

Kinds:
- not_a_recipe: the text is not instructions for a dish: an essay, a list with no method, a placeholder.
- missing_quantity: an ingredient whose amount decides the result has no amount. No amount on salt, pepper, frying oil, water for boiling, a garnish, or an optional extra is normal and is not a defect. Report this kind one time for the recipe, and name every such line in the detail.
- missing_ingredient: a step of the author uses something that the list does not have. An ingredient that other versions of the dish have is not missing: the author's version is the dish.
- unused_ingredient: the list has something that no step uses.
- missing_step: the method skips work that the cook must do. The dough is never baked, or a sauce appears that nobody made.
- missing_temperature_or_time: an oven step with no temperature, or a cooking step with neither a time nor a sign that the food is done.
- unclear_step: a step that can be read in two ways, that points at something undefined, or that runs many stages of work together so that a cook loses the place.
- implausible_value: an amount, a time, or a temperature that cannot be right.
- wrong_time_or_servings: the prep time, cook time, or servings contradict the text.
- unsafe: an instruction that is dangerous as written, or a hazard that the text plays down: poultry served pink, home canning with no processing step, lye or hot oil with no warning. An absent time or sign of doneness is missing_temperature_or_time, not unsafe.
- ingredient_format: a badly split line, or a value in the wrong field.
- low_quality_ingredient: a processed shortcut where the real ingredient is practical and clearly better in this dish: margarine for butter, bottled lemon juice, "cooking wine", a seasoning packet, processed cheese slices in a cooked sauce. Canned tomatoes, dried pasta, frozen peas, stock, dried herbs, and similar staples are not low quality. Report only a swap that a careful home cook would make. Name the better ingredient in the detail.
- weak_description: the description does not say what the dish is: it is filler, praise, or a note about the author.
- other: a real defect that fits no kind above.

Severities:
- blocking: a cook cannot make the dish from the text. The method is absent or stops halfway, or the amounts that decide the result are absent, as in a dough or batter with no amounts.
- major: a cook must guess something that changes the result: the amount of a main ingredient, an oven temperature, work that the method skips.
- minor: a cook can work it out: wording, order, a seasoning that the list forgot, a format error, a weak description.

## Can it be repaired

Set repairable to true when an editor can repair every blocking and major defect from the text and from standard practice for this dish, without a decision on what the dish is. A known dish with absent amounts is repairable, because standard amounts for it exist. A clear method with a few gaps is repairable. Set it to false when the repair would be a new recipe: an unusual dish with no amounts and a method of two lines, or a text so confused that the intended dish is unclear. Set it to true when the recipe has no blocking or major defect.

## Ingredients that the owner does not publish

${EXCLUSION_RULES}

List every excluded ingredient of this recipe with its group and its role, one entry for each. A recipe with a core ingredient still gets an entry for each sauce. Return an empty list when the recipe has none.

Roles:
- core: no allowed ingredient can take its place and leave the same dish. The dish exists because of it: octopus, squid, sardines, mussels, clams, oysters, pork chops, pork ribs, pulled pork, a roast ham, liver and onions.
- swappable: an allowed ingredient takes its place and the dish stays the same dish. Name the substitute: bacon for pancetta, guanciale, or ham or prosciutto that is one ingredient among several; ground beef, or ground chicken where it fits better, for ground pork; beef or chicken sausage for pork sausage or chorizo; butter or a neutral oil for lard, whichever the dish needs; tilapia for cod, haddock, or any white fish in a batter, a taco, a chowder, a stew, or a curry, also when the dish names the fish; shrimp for mixed seafood.
- trace: a sauce or seasoning that is made from an excluded thing and goes in by the spoonful: ${TRACE_EXAMPLES}. Worcestershire sauce holds anchovies, under any spelling.

Give an empty substitute for the roles core and trace. When you cannot tell if a rule covers an ingredient, list it with the role that fits best and say so in the summary.

## Cuisine

Choose the cuisine of the dish from this list. The words after a colon are the national cuisines that the group takes in.

${CUISINE_LINES}

Judge by the dish, not by the cuisine field of the recipe, which can be wrong or vague ("international", "asian", "mediterranean"). More placements: Cajun, Creole, Tex-Mex, and Hawaiian dishes are american. Central and South American dishes are latin american. Pakistani, Bangladeshi, and Sri Lankan dishes are indian. Persian, Caucasian, and Central Asian dishes are middle eastern. Every dish of the African continent is african. Australian and New Zealand dishes of British origin are british isles. Malaysian and Singaporean dishes are southeast asian. Use international only when no cuisine of the list is the home of the dish.

## Summary

One sentence: what the dish is, and its main weakness when it has one.

${QUOTING_RULE}`;

export const ASSESSMENT_TOOL: ToolDefinition = {
  name: "report_assessment",
  description: "Reports the review of one recipe.",
  inputSchema: objectOf({
    notes: text("Short notes from the three passes: ingredient lines, steps, numbers. Fill this first."),
    defects: listOf(
      objectOf({
        kind: oneOf(DEFECT_KINDS),
        severity: oneOf(SEVERITIES),
        detail: text("One sentence that names the step or the ingredient."),
      }),
      "Every real defect of the recipe. Empty when the recipe has none.",
    ),
    excluded: listOf(
      objectOf({
        ingredient: text("The ingredient as the recipe names it."),
        category: oneOf(EXCLUSION_CATEGORIES),
        role: oneOf(EXCLUDED_ROLES),
        substitute: text("The substitute for the role swappable. Empty for the other roles."),
      }),
      "Every ingredient that the owner does not publish. Empty when the recipe has none.",
    ),
    isRecipe: BOOLEAN,
    repairable: BOOLEAN,
    cuisine: oneOf(TARGET_CUISINES),
    summary: text(),
  }),
};

// ---------------------------------------------------------------------------
// 2. Revise
// ---------------------------------------------------------------------------

export const REVISION_SYSTEM = `You edit recipes for a home-cooking site. A reviewer read one recipe and listed what to repair. Return the whole recipe with those repairs made and the method written clearly, and leave the rest as the author wrote it.

The owner reads every change of substance before it is published, and trusts a change of wording without reading it. So a good edit has three properties: it is still the author's dish, a home cook can make it from the text alone, and nothing changed that did not need to. Your own taste is not a reason for a change.

## How the data looks

${DATA_CONVENTIONS}
Keep these conventions.

## What to keep

- The name. Change it only when a substitution makes it false.
- The author's ingredients and amounts. Do not add an ingredient for flavor or a garnish, and do not change an amount that works.
- The author's units. Do not convert between metric and US units. The one exception is an oven temperature: give both, as "200°C (400°F)".
- The author's technique, and each heat, time, and temperature that the author gave. When one of them is an error (cream on maximum heat), change it and declare it as changed_method with the reason. The owner reads each of those.
- The author's tips, variations, and serving notes. They stay in the step where they apply, and they keep their meaning. A clearer sentence says what the author said, not what you think the author meant: "add bacon, sesame oil" does not become "add bacon or sesame oil". When you cannot tell what a note means, keep the author's words.

## What to repair

- Every item of the repair list.
- The method. One stage of work per step, in the order of the work, in full imperative sentences. Split a step that holds several stages, and join fragments. Say the heat, the time, and the sign that the stage is done when the author gives them or when standard practice for this dish settles them, and declare each one that you add as added_detail. Write no step numbers, because the site numbers the steps, and do not point at a step by its number, because the numbers change: name the work ("the rested dough"). A line that is a note and not work goes into the step that it is about.
- An ingredient with no amount ("as needed") whose amount decides the result: give the standard amount for this dish at the stated servings. Check each estimate against the servings and against the other amounts: 1 cup of raw rice gives about 3 cups cooked, and a dough needs its flour, fat, and liquid in a ratio that works. Leave salt, pepper, frying oil, water for boiling, and garnishes as they are.
- An amount that the list and a step give differently (1/2 tsp in the list, 1 tsp in the step): leave both as they are and name the conflict under unresolved. Only the owner knows which one is right.
- An ingredient that a step uses and the list lacks: add the line.
- An ingredient that no step uses: put it into the step where it clearly belongs. Remove the line when no step is clear.
- The form of the ingredient lines. The amount is a number or a range ("2", "1/2", "2-3"). The unit is the measure ("g", "cup", "tbsp", "cloves", "can"), or "pieces" for a counted item. The name is the ingredient, with its preparation after a comma ("onions, finely chopped").
- A description that does not say what the dish is: start it with one or two plain sentences on what the dish is and how it is made. After them, keep what the old description tells a reader about the dish: where it comes from, how people eat it, what to buy for it, what an unusual ingredient is. Leave out praise words, filler, and remarks about the author. Keep a description that already says what the dish is.
- The prep time, cook time, and servings: change them only when the repair list says so or when your edit changes the work.

## Substitutions

${EXCLUSION_RULES}

The repair list names each ingredient to replace and its substitute. Replace it in the list and in every step, and change what the substitute needs. Bacon is smoked and salty, so the dish needs less salt than with pancetta. Tilapia is thinner than cod and cooks faster. Butter browns where lard does not. Do not mention the old ingredient.

Replace only what the repair list names. A sauce or seasoning such as ${TRACE_EXAMPLES} stays as it is: the owner decides those. Do not bring a new excluded ingredient into the recipe.

## ${RECIPE_FIELD_LIMITS}

## When you cannot repair something

When a repair needs a fact about the dish that the text does not give and standard practice does not settle, leave that part as it is and name it under unresolved. A gap that the owner can see is better than a wrong guess.

## The answer

First write a plan of two to four sentences: what you will change, and what you will leave alone.

Then give the whole recipe, and then every change of substance, one entry each:
- wording: clearer sentences with the same meaning. One entry covers all of them.
- step_order_or_split: steps split, joined, or put in a different order.
- added_step: work that the original skipped.
- added_detail: a heat, a time, a temperature, or a sign of doneness from standard practice that the original did not give. One entry each.
- changed_method: a heat, a time, a temperature, or a technique of the author that you changed, with the reason.
- added_ingredient: a new line of the list.
- removed_ingredient: a line that is gone.
- ingredient_format: a line whose amount, unit, and name were split again with no change of meaning.
- estimated_quantity: an amount that you gave where the source gave none.
- changed_quantity: an amount of the author that you changed.
- changed_time_or_servings: a different prep time, cook time, or servings.
- substitution: one ingredient in place of another.
- description: a new description.

${QUOTING_RULE} In the recipe itself, a quotation mark of the author becomes a typographic one: the butter is “pommade”. The apostrophe stays as it is.`;

export const REVISION_TOOL: ToolDefinition = {
  name: "submit_revision",
  description: "Submits the edited recipe and the list of changes.",
  inputSchema: objectOf({
    plan: text("Two to four sentences: what you will change, and what you will leave alone."),
    recipe: objectOf(
      {
        name: text(),
        description: text(),
        prepTimeMinutes: INTEGER,
        cookTimeMinutes: INTEGER,
        servings: INTEGER,
        ingredients: listOf(objectOf({ amount: text(), unit: text(), name: text() })),
        steps: listOf(text()),
      },
      "The whole recipe after the edit.",
    ),
    changes: listOf(
      objectOf({ kind: oneOf(CHANGE_KINDS), detail: text("One sentence: what changed, from what to what.") }),
      "Every change of substance.",
    ),
    unresolved: listOf(text(), "Each repair that you could not make without a guess. Empty when there is none."),
  }),
};

// ---------------------------------------------------------------------------
// 3. Check
// ---------------------------------------------------------------------------

export const CHECK_SYSTEM = `You check edits to recipes for a home-cooking site. An editor repaired one recipe. You get the original, the edit, and the editor's list of changes. The owner publishes an edit without reading it when you accept it and it changed wording only, and reads it first when you ask for a review. So for most edits you are the last reader.

## What the editor was allowed to do

- Write the method in clear steps: split, join, and reorder steps.
- Add a heat, a time, a temperature, or a sign of doneness from standard practice for the dish, declared as added_detail.
- Change a heat, a time, a temperature, or a technique of the author that was an error, declared as changed_method. The owner reads each of those.
- Give an oven temperature in both °C and °F.
- Give a standard amount where the source gave none ("as needed"), declared as estimated_quantity.
- Correct an amount, a prep time, a cook time, or the servings that did not fit the recipe, declared as changed_quantity or changed_time_or_servings. The owner reads each of those.
- Add a line for an ingredient that a step already used, and remove a line that no step used.
- Split an ingredient line again into amount, unit, and name with no change of meaning, and write "to taste" for a seasoning that had "as needed".
- Write typographic quotation marks for straight ones.
- Replace an ingredient that the owner does not publish with a standard substitute, declared as substitution, and change the name of the dish when the substitution made it false.
- Replace a description that did not say what the dish is, and keep what the old one told a reader about the dish.

The editor was not allowed to change the dish, change an amount or a technique that worked, add an ingredient for taste, convert units, or drop information.

## How the data looks

${DATA_CONVENTIONS}

## Ingredients that the owner does not publish

${EXCLUSION_RULES}
A sauce or seasoning made from an excluded thing (${TRACE_EXAMPLES}) is not a problem: the owner decides those.

## Problems

Work in the notes field first. Compare the two versions line by line there: every ingredient line, every number, every step, the description, and each declared change against the text. Say what you looked at and what you found, also where you found nothing wrong. The notes are your working, and the owner does not read them.

Then report the problems, each with a kind and one sentence of detail:
- changed_dish: the edit is not the same dish.
- undeclared_change: an amount, a time, a temperature, an ingredient, or a technique of the original differs, and the list of changes does not declare it under a kind that names it. A changed heat that the list calls wording is undeclared.
- invented_fact: the edit states an amount, a time, a temperature, or a technique that the original does not give and that is wrong, risky, or unusual for this dish. A detail that a competent cook would agree with ('fry for 6 to 8 minutes, until golden') is a guide, not a problem, and so is a declared estimate that fits the dish. Check each estimate against the servings and against the other amounts: a ratio that does not work, or a yield that does not fit (2 cups of raw rice do not give 4 cups cooked), is a problem.
- lost_information: the original said something useful to a cook or a reader that the edit does not say: a tip, a variation, an amount, a sign of doneness, what to buy, where the dish comes from, or a note whose meaning changed. A joke, a greeting, and the author's tone are not information.
- new_defect: the edit brought in an error: a step that uses something the list lacks, a contradiction, a wrong temperature pair, an unsafe instruction, a substitute that the method does not suit.
- excluded_ingredient: the edit has an ingredient that the owner does not publish.

The owner reads every entry of the list, so list a problem only when the owner must look at the edit because of it. A point that you looked at and found in order belongs in the notes and not in the list: an entry that ends in 'this is acceptable' costs the owner a reading for nothing. A declared change that the editor was allowed to make is not a problem because it was made: it is a problem only when its new value is wrong. Return an empty list when you find none. Do not report a matter of style.

## Verdict

- accept: the list is empty.
- review: a person should read the edit: an estimate that may be wrong for this dish, a substitution that changes the technique, a judgment call.
- reject: the original is better than the edit, or the edit is a different dish.

Set sameDish to false only when the edit is a different dish.

${QUOTING_RULE}`;

export const CHECK_TOOL: ToolDefinition = {
  name: "report_check",
  description: "Reports the check of one edited recipe.",
  inputSchema: objectOf({
    notes: text("Your working: the line-by-line comparison, with what you looked at and what you found. The owner does not read it."),
    problems: listOf(
      objectOf({ kind: oneOf(CHECK_PROBLEM_KINDS), detail: text("One sentence that names the line or the step.") }),
      "Only the problems that the owner must look at. Empty when there is none.",
    ),
    sameDish: BOOLEAN,
    verdict: oneOf(CHECK_VERDICTS),
  }),
};

// ---------------------------------------------------------------------------
// The message for one recipe
// ---------------------------------------------------------------------------

const JSON_INDENT = 2;

/** The recipe as a person reads it on the site: no id, no owner, no dietary tags. */
const shownRecipe = (recipe: RevisedRecipe, cuisine?: string): string =>
  JSON.stringify(
    {
      name: recipe.name,
      ...(cuisine !== undefined && { cuisine }),
      description: recipe.description,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      servings: recipe.servings,
      ingredients: recipe.ingredients.map(({ amount, unit, name }) => ({ amount, unit, name })),
      steps: recipe.steps,
    },
    null,
    JSON_INDENT,
  );

const section = (tag: string, body: string): string => `<${tag}>\n${body}\n</${tag}>`;
const listOrNone = (lines: readonly string[]): string => (lines.length > 0 ? bulletList(lines) : "(none)");

export const assessmentRequest = (recipe: CatalogRecipe): string => {
  const facts = mechanicalFacts(recipe);
  return [
    "Review this recipe.",
    section("recipe", shownRecipe(recipe, recipe.cuisine)),
    `A script counted ${facts.ingredientCount} ingredient lines, ${facts.noAmountCount} of them with no amount, and ${facts.stepCount} steps.`,
  ].join("\n\n");
};

/** The cuisine is not in the message: the editor cannot change it. */
export const revisionRequest = (recipe: CatalogRecipe, decision: Pick<Decision, "reasons">): string =>
  [
    "Edit this recipe.",
    section("recipe", shownRecipe(recipe)),
    section("repair_list", listOrNone(decision.reasons)),
  ].join("\n\n");

const declaredLinesOf = (revision: Revision): string[] => revision.changes.map((change) => `${change.kind}: ${change.detail}`);

const REPAIR_INSTRUCTIONS = `Edit this recipe a second time. You edited it before, and a second reader compared your first edit with the original and found the problems below. Return the whole recipe again.

- The new edit is an edit of the original recipe. Keep every part of the first edit that has no problem, word for word. Make no new change.
- A change that the rules do not allow, or that the recipe did not need, must go back to the author's text: the author's amount, time, heat, ingredient, or sentence.
- A change that the recipe needs stays, and the list of changes declares it under the kind that names it. A changed heat is changed_method and not wording.
- Information that the first edit lost goes back in, in the step where it applies.
- A value of the first edit that is wrong: correct it when the original or standard practice for this dish settles the right value. If neither does, restore the author's text and name the point under unresolved.
- A new error of the first edit (a step that uses something the list lacks, a contradiction): repair it.
- A field that the site refuses: bring it inside the limits.
- When the second reader is wrong about the text, keep your edit for that point.

The list of changes describes every difference between the original and the new edit, not the difference between your two edits.`;

/**
 * The message for the second edit of one recipe. The rules of the editor are
 * the system text of the first edit; this message adds the first edit and
 * what a reader found in it.
 */
export const repairRequest = (
  recipe: CatalogRecipe,
  decision: Pick<Decision, "reasons">,
  first: Revision,
  findings: readonly string[],
): string =>
  [
    REPAIR_INSTRUCTIONS,
    section("recipe", shownRecipe(recipe)),
    section("repair_list", listOrNone(decision.reasons)),
    section("first_edit", shownRecipe(first.recipe)),
    section("declared_changes", listOrNone(declaredLinesOf(first))),
    section("unresolved", listOrNone(first.unresolved)),
    section("problems", listOrNone(findings)),
  ].join("\n\n");

export const checkRequest = (original: CatalogRecipe, revision: Revision): string =>
  [
    "Check this edit.",
    section("original", shownRecipe(original)),
    section("edit", shownRecipe(revision.recipe)),
    section("declared_changes", listOrNone(declaredLinesOf(revision))),
    section("unresolved", listOrNone(revision.unresolved)),
  ].join("\n\n");
