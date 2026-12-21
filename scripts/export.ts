/**
 * Export: reads every recipe of a stage and writes them as a seed file. The
 * file has the shape and the order of `scripts/data/catalog.json`, so it can
 * replace that file. The rules are in `scripts/exporting.ts`.
 *
 * The export reads the public list (`GET /recipes`). It needs no key and no
 * sign-in, and it changes nothing in the stage. With no `API_URL` it reads
 * Prod.
 *
 * The list shows a new recipe some moments after its write. Do not run the
 * export at the same time as a load of recipes.
 *
 * Usage:
 *   npm run export                                      Prod -> scripts/data/catalog.export.json
 *   npm run export -- --out=scripts/data/catalog.json   Prod -> the seed file (then read `git diff`)
 *   API_URL=https://api.dev.previa.food npm run export  another stage
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { apiDomainNameOf, SITE_DOMAINS } from "../lib/stage-config";
import { createExportApi, exportCatalog, parseExportArguments } from "./exporting";
import type { GetJson } from "./exporting";

const FAILURE_STATUS = 1;
// The first two entries of process.argv are the runtime and the script.
const FIRST_ARGUMENT_INDEX = 2;
const PROD_API_URL = `https://${apiDomainNameOf(SITE_DOMAINS.prod)}`;
// Not the seed file: a person compares the two files before one replaces the other.
const DEFAULT_OUT_FILE = fileURLToPath(new URL("./data/catalog.export.json", import.meta.url));
const USAGE = "Usage: npm run export [-- --out=<file>]";

const withoutTrailingSlash = (url: string): string => url.replace(/\/$/, "");

const apiUrl = withoutTrailingSlash(process.env.API_URL || PROD_API_URL);

// An answer that is not JSON (a wrong address, a gateway page) has no body here.
const getJson: GetJson = async (path) => {
  const response = await fetch(`${apiUrl}${path}`, { headers: { Accept: "application/json" } });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return { status: response.status, body: undefined };
  }
};

const main = async (): Promise<void> => {
  const exportArguments = parseExportArguments(process.argv.slice(FIRST_ARGUMENT_INDEX));
  if (!exportArguments.ok) {
    console.error(exportArguments.error);
    console.error(USAGE);
    process.exit(FAILURE_STATUS);
  }
  const outFile = exportArguments.out ?? DEFAULT_OUT_FILE;

  const result = await exportCatalog(createExportApi(getJson));
  if (!result.ok) {
    console.error(`The recipes of ${apiUrl} do not make a seed file. The export wrote no file:`);
    for (const error of result.errors) console.error(`  ${error}`);
    process.exit(FAILURE_STATUS);
  }

  await writeFile(outFile, result.text, "utf8");
  console.log(`Export complete: ${result.recipes} recipes from ${apiUrl} -> ${outFile}`);
  if (result.withImage.length > 0) {
    console.log(`A seed file holds no image. ${result.withImage.length} recipes have one in the stage:`);
    for (const name of result.withImage) console.log(`  ${name}`);
  }
};

try {
  await main();
} catch (error) {
  console.error(`Export stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(FAILURE_STATUS);
}
