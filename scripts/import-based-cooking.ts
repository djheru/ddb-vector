/**
 * Converts a local copy of the based.cooking collection into a file in the
 * shape of the seed file (a list of `RecipeInput` records).
 *
 * based.cooking is in the public domain (the Unlicense). The conversion
 * removes contributor credits and donation links, and it leaves out each
 * recipe that credits another cook, another site, or a publication.
 * `scripts/based-cooking.ts` holds the rules. Read the report of each run: it
 * lists every recipe that the conversion left out, and every warning.
 *
 * The store writes 0 minutes and 1 serving for a recipe with no value, and the
 * site shows that number. So the report lists each recipe that lacks a prep
 * time, a cook time, or servings. Read such a recipe and add an estimate to
 * `scripts/based-cooking-estimates.ts`. The same file holds a correction for
 * each value of a file that the text of the recipe contradicts. A warning
 * "correction not used" means that the file changed: read the recipe again.
 *
 * Usage:
 *   git clone --depth 1 https://github.com/LukeSmithxyz/based.cooking /tmp/based.cooking
 *   npx tsx scripts/import-based-cooking.ts /tmp/based.cooking
 *
 * The script writes a file. It does not call an API. The repository does not
 * keep that file: its recipes are in metric units, as they were before the
 * quality pass. `scripts/seed.ts` reads `scripts/data/catalog.json` only, so a
 * recipe of an import reaches a stage only after a person adds it to that file.
 *
 * Options:
 *   --out=<file>        the file to write (default scripts/data/based-cooking.json)
 *   --existing=<file>   a seed file whose recipe names this import must not repeat
 *                       (no default; give it again for more files). With
 *                       --existing=scripts/data/catalog.json the import writes only
 *                       the recipes whose names the catalog does not hold.
 */
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { RecipeInput } from "../functions/shared/types";
import { convertBasedCookingRecipe, FALLBACK_CUISINE, REVIEWED_SLUGS } from "./based-cooking";
import type { ConvertedRecipe, SkippedRecipe } from "./based-cooking";
import { ESTIMATED_FIELDS } from "./based-cooking-estimates";

const FAILURE_STATUS = 1;
const FIRST_ARGUMENT_INDEX = 2;
const JSON_INDENT = 2;
const DEFAULT_OUT_FILE = "scripts/data/based-cooking.json";
const RECIPE_EXTENSION = ".md";
// Hugo section pages such as _index.md are not recipes.
const SECTION_PAGE_PREFIX = "_";

const cliArguments = process.argv.slice(FIRST_ARGUMENT_INDEX);
const sourceDirectory = cliArguments.find((argument) => !argument.startsWith("--"));
const optionValues = (name: string): string[] =>
  cliArguments
    .filter((argument) => argument.startsWith(`--${name}=`))
    .map((argument) => argument.slice(name.length + "--=".length));

if (!sourceDirectory) {
  console.error("Usage: npx tsx scripts/import-based-cooking.ts <path to a based.cooking clone>");
  process.exit(FAILURE_STATUS);
}

const outFile = optionValues("out")[0] ?? DEFAULT_OUT_FILE;
const existingFiles = optionValues("existing");

const contentDirectory = join(sourceDirectory, "content");
const authorsDirectory = join(sourceDirectory, "data", "authors");

/**
 * The names of the contributors of one recipe. The `author` value is a list of
 * names, or the name of a file in data/authors that holds the name and the
 * links of one contributor.
 */
const readAuthorNames = async (markdown: string): Promise<string[]> => {
  const value = /^author:\s*(.*)$/m.exec(markdown)?.[1]?.trim() ?? "";
  const unquoted = value.replace(/^(["'])(.*)\1$/, "$2");
  if (!unquoted) return [];
  const authorFile = join(authorsDirectory, `${unquoted}.json`);
  if (value === unquoted && existsSync(authorFile)) {
    const author = JSON.parse(await readFile(authorFile, "utf8")) as { name?: unknown };
    const slugAsName = unquoted.replaceAll("-", " ");
    return typeof author.name === "string" ? [author.name, slugAsName] : [slugAsName];
  }
  return unquoted
    .split(/,|&|\band\b/)
    .map((name) => name.trim())
    .filter(Boolean);
};

const readExistingNames = async (): Promise<Set<string>> => {
  const files = await Promise.all(existingFiles.map((file) => readFile(file, "utf8")));
  return new Set(
    files.flatMap((file) => (JSON.parse(file) as RecipeInput[]).map((recipe) => recipe.name.toLowerCase())),
  );
};

const countBy = <T>(items: readonly T[], key: (item: T) => string): [string, number][] => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts.entries()].sort((left, right) => right[1] - left[1]);
};

const main = async (): Promise<void> => {
  const fileNames = (await readdir(contentDirectory))
    .filter((name) => name.endsWith(RECIPE_EXTENSION) && !name.startsWith(SECTION_PAGE_PREFIX))
    .sort();
  const [takenNames, conversions] = await Promise.all([
    readExistingNames(),
    Promise.all(
      fileNames.map(async (fileName) => {
        const markdown = await readFile(join(contentDirectory, fileName), "utf8");
        return convertBasedCookingRecipe({
          slug: basename(fileName, RECIPE_EXTENSION),
          markdown,
          authorNames: await readAuthorNames(markdown),
        });
      }),
    ),
  ]);

  const skipped = conversions.filter((conversion): conversion is SkippedRecipe => conversion.kind === "skipped");
  const converted = conversions.filter(
    (conversion): conversion is ConvertedRecipe => conversion.kind === "converted",
  );

  // A recipe name is the identity of a seeded recipe, so a name appears once.
  const duplicates: ConvertedRecipe[] = [];
  const kept: ConvertedRecipe[] = [];
  for (const conversion of converted) {
    const key = conversion.recipe.name.toLowerCase();
    if (takenNames.has(key)) {
      duplicates.push(conversion);
    } else {
      takenNames.add(key);
      kept.push(conversion);
    }
  }

  const recipes = kept.map((conversion) => conversion.recipe);
  await writeFile(outFile, `${JSON.stringify(recipes, null, JSON_INDENT)}\n`);

  console.log(`Source files: ${fileNames.length}`);
  console.log(`Recipes written to ${outFile}: ${recipes.length}`);
  for (const [reason, count] of countBy(skipped, (item) => item.reason)) {
    console.log(`\nLeft out, ${reason}: ${count}`);
    for (const item of skipped.filter((candidate) => candidate.reason === reason)) {
      console.log(`  ${item.slug}: ${item.detail}`);
    }
  }
  if (duplicates.length > 0) {
    console.log(`\nLeft out, the name is already in use: ${duplicates.length}`);
    for (const item of duplicates) console.log(`  ${item.slug}: ${item.recipe.name}`);
  }
  const withWarnings = kept.filter((item) => item.warnings.length > 0);
  if (withWarnings.length > 0) {
    console.log(`\nWarnings: ${withWarnings.length}`);
    for (const item of withWarnings) console.log(`  ${item.slug}: ${item.warnings.join(" | ")}`);
  }
  // A review table names a recipe by its file name. A key with no file does nothing.
  const slugs = new Set(conversions.map((conversion) => conversion.slug));
  const keysWithNoFile = REVIEWED_SLUGS.filter((slug) => !slugs.has(slug));
  if (keysWithNoFile.length > 0) {
    console.log(`\nReview table keys with no file: ${keysWithNoFile.length}`);
    console.log(`  ${keysWithNoFile.join(", ")}`);
  }
  const withDroppedSections = kept.filter((item) => item.droppedSections.length > 0);
  console.log(`\nRecipes with a section that the model has no place for: ${withDroppedSections.length}`);
  for (const item of withDroppedSections) console.log(`  ${item.slug}: ${item.droppedSections.join(", ")}`);

  const cuisines = countBy(recipes, (recipe) => recipe.cuisine);
  console.log(`\nCuisines: ${cuisines.length}`);
  console.log(`  ${cuisines.map(([cuisine, count]) => `${cuisine} ${count}`).join(", ")}`);
  console.log(`  with no cuisine of their own ("${FALLBACK_CUISINE}"): ${cuisines.find(([cuisine]) => cuisine === FALLBACK_CUISINE)?.[1] ?? 0}`);
  console.log(
    `With a prep time: ${recipes.filter((recipe) => recipe.prepTimeMinutes !== undefined).length}, ` +
      `a cook time: ${recipes.filter((recipe) => recipe.cookTimeMinutes !== undefined).length}, ` +
      `servings: ${recipes.filter((recipe) => recipe.servings !== undefined).length}`,
  );
  const estimatedCounts = ESTIMATED_FIELDS.map(
    (field) => `${field} ${kept.filter((item) => item.estimated.includes(field)).length}`,
  );
  console.log(
    `Recipes with an estimate from scripts/based-cooking-estimates.ts: ` +
      `${kept.filter((item) => item.estimated.length > 0).length} (${estimatedCounts.join(", ")})`,
  );
  const correctedCounts = ESTIMATED_FIELDS.map(
    (field) => `${field} ${kept.filter((item) => item.corrected.includes(field)).length}`,
  );
  console.log(
    `Recipes with a correction from scripts/based-cooking-estimates.ts: ` +
      `${kept.filter((item) => item.corrected.length > 0).length} (${correctedCounts.join(", ")})`,
  );
  const incomplete = kept.filter(({ recipe }) => ESTIMATED_FIELDS.some((field) => recipe[field] === undefined));
  console.log(`Recipes that lack a prep time, a cook time, or servings: ${incomplete.length}`);
  for (const item of incomplete) {
    console.log(`  ${item.slug}: ${ESTIMATED_FIELDS.filter((field) => item.recipe[field] === undefined).join(", ")}`);
  }
};

await main();
