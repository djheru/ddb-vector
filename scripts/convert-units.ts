/**
 * Converts the measurements of a catalog snapshot from metric units to United
 * States customary units. The run reads a local file and writes local files.
 * It does not read or change a stage.
 *
 * For each recipe with a metric measurement, a model proposes the changes, and
 * `applyConversion` (`scripts/units.ts`) makes them and checks each number. A
 * recipe with a finding gets one more call with the findings. A recipe that
 * still has a finding is marked `flagged`, for a person to read.
 *
 * Usage:
 *   AWS_PROFILE=<profile> AWS_REGION=us-east-1 npx tsx scripts/convert-units.ts --snapshot=<file> --out=<directory>
 *
 * The snapshot is a JSON array of recipes as `GET /recipes` gives them. The
 * model calls go to Amazon Bedrock, so the credentials need `bedrock:InvokeModel`
 * on the model.
 *
 * Options:
 *   --ids=<file>      a JSON array of recipe ids; the run reads only these recipes
 *   --answers=<file>  a JSON object of recipe id and answer: the conversion that a person wrote for a
 *                     recipe. It takes the place of the answer of the model, and the same check reads it
 *   --model=<id>      the Bedrock model or inference profile (default us.anthropic.claude-sonnet-4-6)
 *   --concurrency=<n> model calls at the same time (default 2)
 *   --rpm=<n>         model calls that start in one minute (default 8). Keep it under the
 *                     Bedrock quota "requests per minute" of the model in the account
 *   --no-calls        make no model call: read the kept answers, and mark the rest `pending`
 *
 * Files in the directory:
 *   unit-answers.json  each answer of the model, with a hash of its request
 *   unit-results.json  for each recipe: the state, the findings, the changes, and the body of the update call
 *   unit-digest.md     every change as one line, the flagged recipes first
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { isRecord } from "../functions/shared/types";
import type { RecipeInput } from "../functions/shared/types";
import { hashOf, parseCatalogRecipe, validationErrorsOf } from "./curation";
import type { CatalogRecipe } from "./curation";
import { addUsage, createRateLimiter, createToolCaller, NO_USAGE } from "./curation-model";
import type { ToolCaller, Usage } from "./curation-model";
import { applyConversion, needsConversion, parseConversionAnswer } from "./units";
import type { Conversion, ConversionAnswer } from "./units";
import { CONVERSION_SYSTEM, CONVERSION_TOOL, conversionRequestOf, correctionRequestOf } from "./units-prompts";

const FAILURE_STATUS = 1;
const FIRST_ARGUMENT_INDEX = 2;
const JSON_INDENT = 2;
const DEFAULT_MODEL_ID = "us.anthropic.claude-sonnet-4-6";
const DEFAULT_CONCURRENCY = "2";
const DEFAULT_REQUESTS_PER_MINUTE = "8";
// Bedrock throttles a burst of calls. The SDK waits longer before each new attempt.
const CLIENT_MAX_ATTEMPTS = 8;
// An answer is a list of short changes. The recipe with the most metric amounts has about 40.
const ANSWER_MAX_TOKENS = 3_000;
const TOKENS_PER_MILLION = 1_000_000;
// Sonnet 4.6 on Bedrock, US dollars for a million tokens: input, output, cache read, cache write.
const PRICE = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } as const;

const fail: (message: string) => never = (message) => {
  console.error(message);
  process.exit(FAILURE_STATUS);
};

const { values: options } = parseArgs({
  args: process.argv.slice(FIRST_ARGUMENT_INDEX),
  options: {
    snapshot: { type: "string" },
    out: { type: "string" },
    ids: { type: "string" },
    answers: { type: "string" },
    model: { type: "string", default: DEFAULT_MODEL_ID },
    concurrency: { type: "string", default: DEFAULT_CONCURRENCY },
    rpm: { type: "string", default: DEFAULT_REQUESTS_PER_MINUTE },
    "no-calls": { type: "boolean", default: false },
  },
});

const snapshotFile = options.snapshot;
const outDirectory = options.out;
const concurrency = Number(options.concurrency);
const requestsPerMinute = Number(options.rpm);
if (snapshotFile === undefined || outDirectory === undefined) {
  fail("Usage: npx tsx scripts/convert-units.ts --snapshot=<file> --out=<directory>");
}
if (!Number.isInteger(concurrency) || concurrency < 1) fail("--concurrency must be a whole number from 1");
if (!(requestsPerMinute > 0)) fail("--rpm must be a number above 0");
const modelId = options.model;
const makesCalls = !options["no-calls"];

type State = "no metric" | "clean" | "flagged" | "pending" | "failed";

/** Who wrote the answer that the result uses. */
type Source = "model" | "model, second answer" | "person";

interface KeptAnswer {
  /** The hash of the request: the model, the prompt, the tool, and the lines of the recipe. */
  readonly hash: string;
  readonly first: ConversionAnswer;
  /** The answer of the second call, when the check had a finding for the first. */
  readonly second?: ConversionAnswer;
  readonly usage: Usage;
}

interface Result {
  readonly recipeId: string;
  readonly name: string;
  readonly state: State;
  readonly source?: Source;
  readonly findings: readonly string[];
  readonly changes: readonly string[];
  /** What the stage must hold before the write: the recipe of the snapshot. */
  readonly expected: RecipeInput;
  /** The body of the update call. Absent when nothing changes. */
  readonly input?: RecipeInput;
  readonly error?: string;
}

const readJson = async (file: string): Promise<unknown> => JSON.parse(await readFile(file, "utf8")) as unknown;
const writeJson = (file: string, value: unknown): Promise<void> => writeFile(file, `${JSON.stringify(value, null, JSON_INDENT)}\n`);

const inputOf = (recipe: CatalogRecipe, converted: Conversion["recipe"] = recipe): RecipeInput => ({
  name: recipe.name,
  cuisine: recipe.cuisine,
  ...(recipe.dietary !== undefined && recipe.dietary.length > 0 && { dietary: [...recipe.dietary] }),
  prepTimeMinutes: recipe.prepTimeMinutes,
  cookTimeMinutes: recipe.cookTimeMinutes,
  servings: recipe.servings,
  description: converted.description,
  ingredients: converted.ingredients.map((ingredient) => ({ ...ingredient })),
  steps: [...converted.steps],
});

const parseKeptAnswer = (value: unknown): KeptAnswer | undefined => {
  if (!isRecord(value) || typeof value.hash !== "string" || !isRecord(value.usage)) return undefined;
  const first = parseConversionAnswer(value.first);
  const second = value.second === undefined ? undefined : parseConversionAnswer(value.second);
  if (first === undefined || (value.second !== undefined && second === undefined)) return undefined;
  return { hash: value.hash, first, ...(second !== undefined && { second }), usage: value.usage as unknown as Usage };
};

const rawSnapshot = await readJson(snapshotFile);
if (!Array.isArray(rawSnapshot)) fail(`${snapshotFile}: the snapshot must be a JSON array of recipes`);
const snapshot: CatalogRecipe[] = rawSnapshot.map((value: unknown, position: number) => {
  const recipe = parseCatalogRecipe(value);
  return recipe ?? fail(`${snapshotFile}: entry ${position} is not a recipe`);
});

const wantedIds = options.ids === undefined ? undefined : new Set((await readJson(options.ids)) as string[]);
const recipes = wantedIds === undefined ? snapshot : snapshot.filter((recipe) => wantedIds.has(recipe.recipeId));

const byHand = new Map<string, ConversionAnswer>();
if (options.answers !== undefined) {
  const raw = await readJson(options.answers);
  if (!isRecord(raw)) fail(`${options.answers}: must be a JSON object of recipe id and answer`);
  for (const [recipeId, value] of Object.entries(raw)) {
    const answer = parseConversionAnswer(value);
    if (answer === undefined) fail(`${options.answers}: the answer for ${recipeId} does not have the shape of an answer`);
    if (!snapshot.some((recipe) => recipe.recipeId === recipeId)) fail(`${options.answers}: the snapshot has no recipe ${recipeId}`);
    byHand.set(recipeId, answer);
  }
}

await mkdir(outDirectory, { recursive: true });
const answersFile = join(outDirectory, "unit-answers.json");
const resultsFile = join(outDirectory, "unit-results.json");
const digestFile = join(outDirectory, "unit-digest.md");

const kept = new Map<string, KeptAnswer>();
if (existsSync(answersFile)) {
  const raw = await readJson(answersFile);
  if (!isRecord(raw)) fail(`${answersFile}: must be a JSON object`);
  for (const [recipeId, value] of Object.entries(raw)) {
    const answer = parseKeptAnswer(value);
    if (answer !== undefined) kept.set(recipeId, answer);
  }
}
// One write at a time: two finished calls must not write the file at the same moment.
let lastWrite: Promise<void> = Promise.resolve();
const keep = (recipeId: string, answer: KeptAnswer): Promise<void> => {
  kept.set(recipeId, answer);
  lastWrite = lastWrite.then(() => writeJson(answersFile, Object.fromEntries(kept)));
  return lastWrite;
};

const callTool: ToolCaller | undefined = makesCalls
  ? createToolCaller(new BedrockRuntimeClient({ maxAttempts: CLIENT_MAX_ATTEMPTS }), modelId, createRateLimiter(requestsPerMinute))
  : undefined;

let usedNow = NO_USAGE;
let callsNow = 0;

const ask = async (user: string): Promise<{ answer: ConversionAnswer; usage: Usage }> => {
  if (callTool === undefined) throw new Error("no model call in this run");
  const answer = await callTool({ system: CONVERSION_SYSTEM, user, tool: CONVERSION_TOOL, maxTokens: ANSWER_MAX_TOKENS, parse: parseConversionAnswer });
  usedNow = addUsage(usedNow, answer.usage);
  callsNow += answer.requests;
  return { answer: answer.value, usage: answer.usage };
};

const resultOf = (recipe: CatalogRecipe, conversion: Conversion, source: Source): Result => {
  const input = inputOf(recipe, conversion.recipe);
  const findings = [...conversion.findings, ...validationErrorsOf(input).map((error) => `the API would refuse the recipe: ${error}`)];
  return {
    recipeId: recipe.recipeId,
    name: recipe.name,
    state: findings.length === 0 ? "clean" : "flagged",
    source,
    findings,
    changes: conversion.changes,
    expected: inputOf(recipe),
    input,
  };
};

const convert = async (recipe: CatalogRecipe): Promise<Result> => {
  const base = { recipeId: recipe.recipeId, name: recipe.name, findings: [], changes: [], expected: inputOf(recipe) };
  const written = byHand.get(recipe.recipeId);
  if (written !== undefined) return resultOf(recipe, applyConversion(recipe, written), "person");
  if (!needsConversion(recipe)) return { ...base, state: "no metric" };

  const user = conversionRequestOf(recipe);
  const hash = hashOf([modelId, CONVERSION_SYSTEM, CONVERSION_TOOL, user]);
  let answer = kept.get(recipe.recipeId);
  if (answer?.hash !== hash) {
    if (!makesCalls) return { ...base, state: "pending" };
    const first = await ask(user);
    answer = { hash, first: first.answer, usage: first.usage };
    await keep(recipe.recipeId, answer);
  }
  const firstTry = applyConversion(recipe, answer.first);
  if (firstTry.findings.length === 0) return resultOf(recipe, firstTry, "model");

  if (answer.second === undefined) {
    if (!makesCalls) return resultOf(recipe, firstTry, "model");
    const second = await ask(correctionRequestOf(recipe, answer.first, firstTry.findings));
    answer = { ...answer, second: second.answer, usage: addUsage(answer.usage, second.usage) };
    await keep(recipe.recipeId, answer);
  }
  const secondTry = answer.second === undefined ? firstTry : applyConversion(recipe, answer.second);
  // The second answer stands when the check finds no more in it than in the first.
  return secondTry.findings.length <= firstTry.findings.length
    ? resultOf(recipe, secondTry, "model, second answer")
    : resultOf(recipe, firstTry, "model");
};

const results: Result[] = new Array<Result>(recipes.length);
let next = 0;
let done = 0;
const worker = async (): Promise<void> => {
  while (next < recipes.length) {
    const position = next;
    next += 1;
    const recipe = recipes[position];
    if (recipe === undefined) continue;
    try {
      results[position] = await convert(recipe);
    } catch (error) {
      results[position] = {
        recipeId: recipe.recipeId,
        name: recipe.name,
        state: "failed",
        findings: [],
        changes: [],
        expected: inputOf(recipe),
        error: error instanceof Error ? error.message : String(error),
      };
    }
    done += 1;
    const result = results[position];
    if (result !== undefined && result.state !== "no metric") console.log(`${done}/${recipes.length} ${result.state}: ${recipe.name}`);
  }
};
await Promise.all(Array.from({ length: concurrency }, worker));
await lastWrite;

const STATE_ORDER: readonly State[] = ["failed", "pending", "flagged", "clean", "no metric"];
const digest: string[] = ["# Unit conversion", ""];
for (const state of STATE_ORDER) {
  const group = results.filter((result) => result.state === state);
  if (group.length === 0 || state === "no metric") continue;
  digest.push(`## ${state} (${group.length})`, "");
  for (const result of group) {
    digest.push(`### ${result.name}${result.source === undefined || result.source === "model" ? "" : ` (${result.source})`}`);
    if (result.error !== undefined) digest.push(`- ERROR: ${result.error}`);
    for (const finding of result.findings) digest.push(`- FINDING ${finding}`);
    for (const change of result.changes) digest.push(`- ${change}`);
    digest.push("");
  }
}

await Promise.all([writeJson(resultsFile, { model: modelId, results }), writeFile(digestFile, `${digest.join("\n")}\n`)]);

const count = (state: State): number => results.filter((result) => result.state === state).length;
const usedTotal = [...kept.values()].reduce((sum, answer) => addUsage(sum, answer.usage), NO_USAGE);
const dollarsOf = (usage: Usage): string =>
  (
    (usage.inputTokens * PRICE.input +
      usage.outputTokens * PRICE.output +
      usage.cacheReadInputTokens * PRICE.cacheRead +
      usage.cacheWriteInputTokens * PRICE.cacheWrite) /
    TOKENS_PER_MILLION
  ).toFixed(2);
console.log(
  JSON.stringify({
    recipes: results.length,
    ...Object.fromEntries(STATE_ORDER.map((state) => [state, count(state)])),
    changes: results.reduce((sum, result) => sum + result.changes.length, 0),
    callsNow,
    usedNow,
    dollarsNow: dollarsOf(usedNow),
    dollarsOfEveryKeptAnswer: dollarsOf(usedTotal),
  }),
);
console.log(`Wrote ${resultsFile} and ${digestFile}`);
