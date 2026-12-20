/**
 * Seeder: loads the recipes of `scripts/data/catalog.json` into a deployed
 * stage. It creates each recipe whose name the stage does not hold, so a second
 * run creates only what the first run did not. The rules are in
 * `scripts/seeding.ts`.
 *
 * The seeder uses the GraphQL API, which is the curator path: its API key is
 * not a user, so the seeded recipes have no owner and no signed-in user can
 * change them. The REST API accepts a write only from a signed-in user.
 *
 * Each create calls Bedrock for the embedding. A full load of the file takes
 * some minutes.
 *
 * Usage: GRAPHQL_URL=https://... GRAPHQL_API_KEY=... npx tsx scripts/seed.ts
 */
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createSeedApi, parseSeedFile, seedCatalog } from "./seeding";
import type { GraphqlSend } from "./seeding";

const FAILURE_STATUS = 1;
const SEED_FILE = fileURLToPath(new URL("./data/catalog.json", import.meta.url));

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(FAILURE_STATUS);
  }
  return value;
};

const graphqlUrl = requireEnv("GRAPHQL_URL");
const graphqlApiKey = requireEnv("GRAPHQL_API_KEY");

// GraphQL reports a failed operation in the errors array with status 200, so
// the body is the answer for every status.
const send: GraphqlSend = async (query, variables) => {
  const response = await fetch(graphqlUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": graphqlApiKey },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
};

const main = async (): Promise<void> => {
  const seedFile = parseSeedFile(await readFile(SEED_FILE, "utf8"));
  if (!seedFile.ok) {
    console.error(`${SEED_FILE} is not a valid seed file:`);
    for (const error of seedFile.errors) console.error(`  ${error}`);
    process.exit(FAILURE_STATUS);
  }

  const report = await seedCatalog(seedFile.recipes, {
    ...createSeedApi(send),
    pause: (milliseconds) => delay(milliseconds),
    report: (line) => console.log(line),
  });

  console.log(
    `Seed complete: ${report.created} created, ${report.alreadyInStage} already in the stage, ` +
      `${report.failed.length} failed, ${report.notAttempted} not attempted ` +
      `(${report.inSeed} recipes in the seed file)`,
  );
  if (report.notAttempted > 0) {
    console.error("The run stopped: every create of one batch failed. Run the seeder again later.");
  }
  if (report.failed.length > 0 || report.notAttempted > 0) process.exit(FAILURE_STATUS);
};

try {
  await main();
} catch (error) {
  console.error(`Seed stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(FAILURE_STATUS);
}
