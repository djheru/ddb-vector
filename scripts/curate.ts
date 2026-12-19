/**
 * Runs the quality pass over a snapshot of the catalog. The pass reads a local
 * file and writes local files. It does not read or change a stage: the snapshot
 * and the later write to a stage are separate steps.
 *
 * Stages, in this order:
 *
 *   assess   one model call for each recipe: defects, excluded ingredients, cuisine
 *   revise   one model call for each recipe that needs a repair: the whole edited recipe
 *   check    one model call for each revision: a second reader compares it with the original
 *   repair   optional. One model call for each revision with a problem: the editor gets the problems
 *            and edits the recipe a second time. Then one model call for each second edit: the second
 *            reader checks it. The second edit takes the place of the first when it stands as well or better
 *   report   no model call: writes report.md (the tables), review.md (each revision that a person
 *            reads, as changed lines with a number), and results.json (for the write step)
 *
 * `scripts/curation.ts` holds the rules that turn an answer into a decision.
 * `scripts/curation-prompts.ts` holds what the model is told. Each answer is
 * kept with a hash of the request, so a second run calls the model only for a
 * recipe, a prompt, or a model that changed.
 *
 * Usage:
 *   AWS_PROFILE=<profile> AWS_REGION=us-east-1 npx tsx scripts/curate.ts <stage> --snapshot=<file> --out=<directory>
 *
 * The snapshot is a JSON array of recipes as `GET /recipes` gives them. The
 * model calls go to Amazon Bedrock, so the credentials need `bedrock:InvokeModel`
 * on the model.
 *
 * Options:
 *   --ids=<file>         a JSON array of recipe ids; the run reads only these recipes
 *   --remove=<file>      a JSON object of recipe id and reason: the removals that a person decided
 *                        (the weaker recipe of a near-duplicate pair). Give it to revise, check, repair, and report
 *   --problems=<file>    a JSON object of recipe id and problem: what a person found in a revision that
 *                        the check accepted. The revision goes to the repair stage. Give it to repair and report
 *   --model=<id>         the Bedrock model or inference profile (default us.anthropic.claude-sonnet-4-6)
 *   --concurrency=<n>    model calls at the same time (default 4)
 *   --rpm=<n>            model calls that start in one minute (default 8). Keep it under the
 *                        Bedrock quota "requests per minute" of the model in the account
 *   --details=<which>    the revisions that report.md prints in full: review (default), all, none
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { isRecord } from "../functions/shared/types";
import type { Ingredient, RecipeInput } from "../functions/shared/types";
import {
  contentOf,
  decide,
  diffRecipes,
  changedLinesOf,
  evaluationOf,
  findExcludedTerms,
  isSubstanceChange,
  prefersSecondEdit,
  repairFindingsOf,
  REVIEW_GROUPS,
  hashOf,
  parseAssessment,
  parseCatalogRecipe,
  parseCheckReport,
  parseTextByRecipe,
  parseRevision,
  toRecipeInput,
  validationErrorsOf,
  withProblemByHand,
  withRemovalByHand,
} from "./curation";
import type {
  Assessment,
  CatalogRecipe,
  CheckReport,
  Decision,
  Evaluation,
  ExcludedTerm,
  RecipeDiff,
  RevisedRecipe,
  Revision,
  ReviewGroup,
  Tier,
} from "./curation";
import { addUsage, createRateLimiter, createToolCaller, NO_USAGE } from "./curation-model";
import type { ToolCaller, ToolDefinition, Usage } from "./curation-model";
import {
  ASSESSMENT_SYSTEM,
  ASSESSMENT_TOOL,
  assessmentRequest,
  CHECK_SYSTEM,
  CHECK_TOOL,
  checkRequest,
  repairRequest,
  REVISION_SYSTEM,
  REVISION_TOOL,
  revisionRequest,
} from "./curation-prompts";

const FAILURE_STATUS = 1;
const FIRST_ARGUMENT_INDEX = 2;
const JSON_INDENT = 2;
const DEFAULT_MODEL_ID = "us.anthropic.claude-sonnet-4-6";
const DEFAULT_CONCURRENCY = "4";
// A new account has a quota of 10 requests per minute for a Claude model. The
// SDK repeats a refused call, so the default leaves room for that.
const DEFAULT_REQUESTS_PER_MINUTE = "8";
// Bedrock throttles a burst of calls. The SDK waits longer before each new attempt.
const CLIENT_MAX_ATTEMPTS = 8;
// Output limits. An assessment and a check are lists of short sentences. A
// revision is a whole recipe: the longest of the catalog is about 3,000 tokens.
const ASSESSMENT_MAX_TOKENS = 2_000;
const REVISION_MAX_TOKENS = 8_000;
/** The check writes its line-by-line working before its findings, and a long recipe has 25 steps. */
const CHECK_MAX_TOKENS = 4_000;
const MILLISECONDS_PER_SECOND = 1_000;

const STAGE_NAMES = ["assess", "revise", "check", "repair", "report"] as const;
type StageName = (typeof STAGE_NAMES)[number];
const DETAIL_LEVELS = ["review", "all", "none"] as const;
type DetailLevel = (typeof DETAIL_LEVELS)[number];

const isOneOf =
  <Value extends string>(values: readonly Value[]) =>
  (value: unknown): value is Value =>
    typeof value === "string" && (values as readonly string[]).includes(value);

// The explicit type lets the compiler see that code after a call does not run.
const fail: (message: string) => never = (message) => {
  console.error(message);
  process.exit(FAILURE_STATUS);
};

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const { values: options, positionals } = parseArgs({
  args: process.argv.slice(FIRST_ARGUMENT_INDEX),
  allowPositionals: true,
  options: {
    snapshot: { type: "string" },
    out: { type: "string" },
    ids: { type: "string" },
    remove: { type: "string" },
    problems: { type: "string" },
    model: { type: "string", default: DEFAULT_MODEL_ID },
    concurrency: { type: "string", default: DEFAULT_CONCURRENCY },
    rpm: { type: "string", default: DEFAULT_REQUESTS_PER_MINUTE },
    details: { type: "string", default: "review" },
  },
});

const stageName = positionals[0];
const snapshotFile = options.snapshot;
const outDirectory = options.out;
const concurrency = Number(options.concurrency);
const requestsPerMinute = Number(options.rpm);
const detailLevel = options.details;

if (!isOneOf(STAGE_NAMES)(stageName) || snapshotFile === undefined || outDirectory === undefined) {
  fail(`Usage: npx tsx scripts/curate.ts <${STAGE_NAMES.join("|")}> --snapshot=<file> --out=<directory>`);
}
if (!Number.isInteger(concurrency) || concurrency < 1) fail("--concurrency must be a whole number from 1");
if (!(requestsPerMinute > 0)) fail("--rpm must be a number above 0");
if (!isOneOf(DETAIL_LEVELS)(detailLevel)) fail(`--details must be one of ${DETAIL_LEVELS.join(", ")}`);
const modelId = options.model;

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

const readJson = async (file: string): Promise<unknown> => JSON.parse(await readFile(file, "utf8")) as unknown;
const writeJson = (file: string, value: unknown): Promise<void> =>
  writeFile(file, `${JSON.stringify(value, null, JSON_INDENT)}\n`);

const readSnapshot = async (file: string): Promise<CatalogRecipe[]> => {
  const items = await readJson(file);
  if (!Array.isArray(items)) return fail(`${file}: not a JSON array`);
  return items.map(
    (item, index) => parseCatalogRecipe(item) ?? fail(`${file}: item ${index} is not a recipe of the catalog`),
  );
};

const selectRecipes = async (recipes: readonly CatalogRecipe[], idsFile: string | undefined): Promise<CatalogRecipe[]> => {
  if (idsFile === undefined) return [...recipes];
  const ids = await readJson(idsFile);
  if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string")) {
    return fail(`${idsFile}: not a JSON array of recipe ids`);
  }
  const byId = new Map(recipes.map((recipe) => [recipe.recipeId, recipe]));
  return ids.map((id) => byId.get(id) ?? fail(`${idsFile}: the snapshot has no recipe ${id}`));
};

/** One answer of the model, with the hash of the request that it answers. */
interface Stamped<Value> {
  readonly stamp: string;
  readonly value: Value;
  readonly usage: Usage;
}
type Answers<Value> = Map<string, Stamped<Value>>;

const parseUsage = (value: unknown): Usage =>
  isRecord(value)
    ? {
        inputTokens: Number(value.inputTokens ?? 0),
        outputTokens: Number(value.outputTokens ?? 0),
        cacheReadInputTokens: Number(value.cacheReadInputTokens ?? 0),
        cacheWriteInputTokens: Number(value.cacheWriteInputTokens ?? 0),
      }
    : NO_USAGE;

const readAnswers = async <Value>(file: string, parse: (value: unknown) => Value | undefined): Promise<Answers<Value>> => {
  const answers: Answers<Value> = new Map();
  if (!existsSync(file)) return answers;
  const stored = await readJson(file);
  if (!isRecord(stored)) return fail(`${file}: not a JSON object`);
  for (const [recipeId, entry] of Object.entries(stored)) {
    const value = isRecord(entry) ? parse(entry.value) : undefined;
    // An entry of an older shape is ignored, and the stage asks the model again.
    if (!isRecord(entry) || typeof entry.stamp !== "string" || value === undefined) continue;
    answers.set(recipeId, { stamp: entry.stamp, value, usage: parseUsage(entry.usage) });
  }
  return answers;
};

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

interface Stage<Value> {
  readonly title: string;
  readonly file: string;
  readonly system: string;
  readonly tool: ToolDefinition;
  readonly maxTokens: number;
  readonly parse: (value: unknown) => Value | undefined;
}

const ASSESS: Stage<Assessment> = {
  title: "assess",
  file: "assessments.json",
  system: ASSESSMENT_SYSTEM,
  tool: ASSESSMENT_TOOL,
  maxTokens: ASSESSMENT_MAX_TOKENS,
  parse: parseAssessment,
};

const REVISE: Stage<Revision> = {
  title: "revise",
  file: "revisions.json",
  system: REVISION_SYSTEM,
  tool: REVISION_TOOL,
  maxTokens: REVISION_MAX_TOKENS,
  parse: parseRevision,
};

const CHECK: Stage<CheckReport> = {
  title: "check",
  file: "checks.json",
  system: CHECK_SYSTEM,
  tool: CHECK_TOOL,
  maxTokens: CHECK_MAX_TOKENS,
  parse: parseCheckReport,
};

/** The second edit. The rules of the editor are those of the first edit; the message carries the problems. */
const REPAIR: Stage<Revision> = { ...REVISE, title: "repair", file: "repairs.json" };

/**
 * The check of a second edit. It has its own file: the message of a second
 * edit holds the problems of the first check, so that answer must stay.
 */
const RECHECK: Stage<CheckReport> = { ...CHECK, title: "recheck", file: "rechecks.json" };

interface Job {
  readonly recipe: CatalogRecipe;
  /** The message for the model. */
  readonly user: string;
}

/** The hash of everything that decides an answer: the model, the prompt, the tool, and the message. */
const stampOf = <Value>(stage: Stage<Value>, job: Job): string =>
  hashOf([modelId, stage.system, stage.tool, stage.maxTokens, job.user]);

/** The stored answer to a job. `undefined` when the model has not answered this exact request. */
const answerTo = <Value>(answers: Answers<Value>, stage: Stage<Value>, job: Job): Stamped<Value> | undefined => {
  const stored = answers.get(job.recipe.recipeId);
  return stored !== undefined && stored.stamp === stampOf(stage, job) ? stored : undefined;
};

const pathOf = <Value>(stage: Stage<Value>): string => join(outDirectory, stage.file);
const loadAnswers = <Value>(stage: Stage<Value>): Promise<Answers<Value>> => readAnswers(pathOf(stage), stage.parse);

const formatUsage = (usage: Usage): string =>
  `input ${usage.inputTokens}, output ${usage.outputTokens}, cache read ${usage.cacheReadInputTokens}, cache write ${usage.cacheWriteInputTokens}`;

const runPool = async <Item>(items: readonly Item[], limit: number, work: (item: Item) => Promise<void>): Promise<void> => {
  const queue = [...items];
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
};

/** Calls the model for each job with no stored answer, and writes the file after each answer. */
const runStage = async <Value>(stage: Stage<Value>, jobs: readonly Job[], callTool: ToolCaller): Promise<void> => {
  const answers = await loadAnswers(stage);
  const open = jobs.filter((job) => answerTo(answers, stage, job) === undefined);
  console.log(`${stage.title}: ${jobs.length} recipes, ${jobs.length - open.length} answered before, ${open.length} to call`);

  const failures: string[] = [];
  let used = NO_USAGE;
  let done = 0;
  // One write at a time: two writes of the same file at once can mix their bytes.
  let saved: Promise<void> = Promise.resolve();
  await runPool(open, concurrency, async (job) => {
    const startedAt = Date.now();
    let note = "failed";
    try {
      const { value, usage, requests } = await callTool({ ...stage, user: job.user });
      note = `${requests} ${requests === 1 ? "request" : "requests"}`;
      answers.set(job.recipe.recipeId, { stamp: stampOf(stage, job), value, usage });
      used = addUsage(used, usage);
      saved = saved.then(() => writeJson(pathOf(stage), Object.fromEntries(answers)));
      await saved;
    } catch (error) {
      failures.push(`${job.recipe.name}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
    }
    done += 1;
    const seconds = Math.round((Date.now() - startedAt) / MILLISECONDS_PER_SECOND);
    console.log(`  ${stage.title} ${done}/${open.length} ${job.recipe.name} (${seconds} s, ${note})`);
  });

  console.log(`${stage.title}: tokens of this run: ${formatUsage(used)}`);
  if (failures.length === 0) return;
  console.error(`${stage.title}: ${failures.length} failed. Run the stage again to repeat them.`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exitCode = FAILURE_STATUS;
};

const assessJobOf = (recipe: CatalogRecipe): Job => ({ recipe, user: assessmentRequest(recipe) });
const reviseJobOf = (recipe: CatalogRecipe, decision: Decision): Job => ({ recipe, user: revisionRequest(recipe, decision) });
const checkJobOf = (recipe: CatalogRecipe, revision: Revision): Job => ({ recipe, user: checkRequest(recipe, revision) });
const repairJobOf = (recipe: CatalogRecipe, decision: Decision, first: Revision, findings: readonly string[]): Job => ({
  recipe,
  user: repairRequest(recipe, decision, first, findings),
});

// ---------------------------------------------------------------------------
// The state of one recipe after the stages that ran
// ---------------------------------------------------------------------------

/** The request of each stage for one recipe. A stage with no request has nothing to ask about the recipe. */
interface Jobs {
  readonly revise?: Job;
  readonly check?: Job;
  readonly repair?: Job;
  readonly recheck?: Job;
}

type EditRound = "first" | "second";

interface Outcome {
  readonly recipe: CatalogRecipe;
  readonly assessment?: Assessment;
  readonly decision?: Decision;
  /** The edit that the report shows: the second edit when it took the place of the first. */
  readonly revision?: Revision;
  /** The check of that edit. */
  readonly check?: CheckReport;
  readonly diff?: RecipeDiff;
  readonly validationErrors: readonly string[];
  /** Excluded words that the revision still has. */
  readonly remainingExcluded: readonly ExcludedTerm[];
  readonly tier?: Tier;
  /** Why a person reads the revision. Empty for a revision of wording, and before the check. */
  readonly reviewReasons: readonly string[];
  /** The part of review.md that holds the revision. Absent for tier `auto` and before the check. */
  readonly reviewGroup?: ReviewGroup;
  readonly round?: EditRound;
  /** What the editor was told before the second edit. Empty when the first edit has no problem. */
  readonly findings: readonly string[];
  /** True when a second edit exists and stands worse than the first. The report shows the first. */
  readonly secondEditDropped: boolean;
  /** The stage that has no answer for this recipe yet. */
  readonly pending?: StageName;
  readonly jobs: Jobs;
  readonly usage: Usage;
}

interface AllAnswers {
  readonly assessments: Answers<Assessment>;
  readonly revisions: Answers<Revision>;
  readonly checks: Answers<CheckReport>;
  readonly repairs: Answers<Revision>;
  readonly rechecks: Answers<CheckReport>;
}

const loadAllAnswers = async (): Promise<AllAnswers> => {
  const [assessments, revisions, checks, repairs, rechecks] = await Promise.all([
    loadAnswers(ASSESS),
    loadAnswers(REVISE),
    loadAnswers(CHECK),
    loadAnswers(REPAIR),
    loadAnswers(RECHECK),
  ]);
  return { assessments, revisions, checks, repairs, rechecks };
};

/** What a person decided: the removals, and the problems in revisions that the check accepted. */
interface ByHand {
  readonly removals: ReadonlyMap<string, string>;
  readonly problems: ReadonlyMap<string, string>;
}

/** One edit with what the scripts find in it. */
interface Edit {
  readonly revision: Revision;
  readonly diff: RecipeDiff;
  readonly validationErrors: readonly string[];
  readonly remainingExcluded: readonly ExcludedTerm[];
}

const editOf = (recipe: CatalogRecipe, decision: Decision, revision: Revision): Edit => ({
  revision,
  diff: diffRecipes(recipe, revision.recipe),
  validationErrors: validationErrorsOf(toRecipeInput(recipe, revision.recipe, decision.cuisine)),
  remainingExcluded: findExcludedTerms(revision.recipe),
});

const evaluate = (edit: Edit, check: CheckReport): Evaluation =>
  evaluationOf(edit.diff, check, edit.validationErrors, edit.remainingExcluded, edit.revision.changes, edit.revision.unresolved);

const outcomeOf = (recipe: CatalogRecipe, answers: AllAnswers, byHand: ByHand): Outcome => {
  const none = { recipe, validationErrors: [], remainingExcluded: [], reviewReasons: [], findings: [], secondEditDropped: false };
  const assessed = answerTo(answers.assessments, ASSESS, assessJobOf(recipe));
  if (assessed === undefined) return { ...none, pending: "assess", jobs: {}, usage: NO_USAGE };
  const assessment = assessed.value;
  const decision = withRemovalByHand(decide(recipe, assessment), byHand.removals.get(recipe.recipeId));
  if (decision.verdict !== "improve") return { ...none, assessment, decision, jobs: {}, usage: assessed.usage };

  const revise = reviseJobOf(recipe, decision);
  const revised = answerTo(answers.revisions, REVISE, revise);
  if (revised === undefined) return { ...none, assessment, decision, pending: "revise", jobs: { revise }, usage: assessed.usage };
  const first = editOf(recipe, decision, revised.value);
  const check = checkJobOf(recipe, first.revision);
  const checked = answerTo(answers.checks, CHECK, check);
  const usedBeforeCheck = addUsage(assessed.usage, revised.usage);
  if (checked === undefined) {
    return { ...none, ...first, assessment, decision, round: "first", pending: "check", jobs: { revise, check }, usage: usedBeforeCheck };
  }

  const problemByHand = byHand.problems.get(recipe.recipeId);
  const firstEvaluation = withProblemByHand(evaluate(first, checked.value), problemByHand);
  const findings = repairFindingsOf(checked.value, first.validationErrors, problemByHand);
  const firstOutcome = {
    ...none,
    ...first,
    ...firstEvaluation,
    assessment,
    decision,
    check: checked.value,
    round: "first",
    findings,
    usage: addUsage(usedBeforeCheck, checked.usage),
  } satisfies Omit<Outcome, "jobs">;
  if (findings.length === 0) return { ...firstOutcome, jobs: { revise, check } };

  // The repair stage is optional: with no second edit, the first edit stands.
  const repair = repairJobOf(recipe, decision, first.revision, findings);
  const repaired = answerTo(answers.repairs, REPAIR, repair);
  if (repaired === undefined) return { ...firstOutcome, jobs: { revise, check, repair } };
  const second = editOf(recipe, decision, repaired.value);
  const recheck = checkJobOf(recipe, second.revision);
  const jobs: Jobs = { revise, check, repair, recheck };
  const rechecked = answerTo(answers.rechecks, RECHECK, recheck);
  const usedBeforeRecheck = addUsage(firstOutcome.usage, repaired.usage);
  if (rechecked === undefined) return { ...firstOutcome, pending: "repair", jobs, usage: usedBeforeRecheck };

  const usage = addUsage(usedBeforeRecheck, rechecked.usage);
  const secondEvaluation = evaluate(second, rechecked.value);
  if (!prefersSecondEdit(firstEvaluation, secondEvaluation)) return { ...firstOutcome, secondEditDropped: true, jobs, usage };
  return { ...firstOutcome, ...second, ...secondEvaluation, check: rechecked.value, round: "second", jobs, usage };
};

// ---------------------------------------------------------------------------
// results.json: what the write step does with each recipe
// ---------------------------------------------------------------------------

type Action = "none" | "update" | "delete" | "pending";

interface RecipeResult {
  readonly recipeId: string;
  readonly name: string;
  /** The hash of the recipe in the snapshot. The write step skips a recipe that changed after the snapshot. */
  readonly snapshotHash: string;
  readonly action: Action;
  readonly verdict?: Decision["verdict"];
  /** The tier of the revision. Absent when the recipe has no revision. */
  readonly tier?: Tier;
  /** The part of review.md that holds the revision. Absent for a tier other than `review`. */
  readonly reviewGroup?: ReviewGroup;
  /** `second` when the revision is the second edit of the repair stage. */
  readonly round?: EditRound;
  readonly cuisineBefore: string;
  readonly cuisineAfter?: string;
  readonly reasons: readonly string[];
  /** Why a person reads the revision before the write step sends it. Empty for tier `auto`. */
  readonly reviewReasons: readonly string[];
  /** The number of the revision in review.md. Absent when review.md does not hold it. */
  readonly reviewNumber?: number;
  readonly contentChanges: readonly string[];
  /** The body of the update call. With a refused revision it changes the cuisine only. */
  readonly input?: RecipeInput;
}

const resultOf = (outcome: Outcome): RecipeResult => {
  const { recipe, decision, revision, tier, pending, round } = outcome;
  const reviewGroup = tier === "review" ? outcome.reviewGroup : undefined;
  const base = {
    recipeId: recipe.recipeId,
    name: recipe.name,
    snapshotHash: hashOf(contentOf(recipe)),
    cuisineBefore: recipe.cuisine,
    reviewReasons: outcome.reviewReasons,
  };
  if (decision === undefined || pending !== undefined) {
    return { ...base, action: "pending", verdict: decision?.verdict, reasons: decision?.reasons ?? [], contentChanges: [] };
  }
  const described = { ...base, verdict: decision.verdict, cuisineAfter: decision.cuisine, reasons: decision.reasons };
  if (decision.verdict === "remove") return { ...described, action: "delete", contentChanges: [] };

  const accepted = revision !== undefined && tier !== "rejected" ? revision.recipe : undefined;
  const edit = { tier, ...(reviewGroup !== undefined && { reviewGroup }), ...(round !== undefined && { round }) };
  if (accepted === undefined && !decision.cuisineChanged) return { ...described, ...edit, action: "none", contentChanges: [] };
  return {
    ...described,
    ...edit,
    action: "update",
    contentChanges: accepted === undefined ? [] : (outcome.diff?.contentChanges ?? []),
    input: toRecipeInput(recipe, accepted ?? recipe, decision.cuisine),
  };
};

// ---------------------------------------------------------------------------
// report.md
// ---------------------------------------------------------------------------

const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
const tableOf = (header: readonly string[], rows: readonly (readonly string[])[]): string =>
  [header, header.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");
const bullets = (lines: readonly string[]): string => (lines.length > 0 ? lines.map((line) => `- ${line}`).join("\n") : "- (none)");
const numbered = (lines: readonly string[]): string => lines.map((line, index) => `${index + 1}. ${line}`).join("\n");
const lineOf = (ingredient: Ingredient): string => `${ingredient.amount} ${ingredient.unit} ${ingredient.name}`;
const countBy = <Item>(items: readonly Item[], keyOf: (item: Item) => string): [string, number][] => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right));
};
const byName = (left: Outcome, right: Outcome): number => left.recipe.name.localeCompare(right.recipe.name);

/** The review tier has two kinds: a reader found a problem, or the check accepted and the edit changes substance. */
const tierLabelOf = (outcome: Outcome): string => {
  if (outcome.tier !== "review") return `improve, revision ${outcome.tier ?? "not ready"}`;
  return `improve, revision review (${outcome.reviewGroup === "check" ? "a reader found problems" : "the check accepted it"})`;
};

const SECOND_EDIT_NOTE = "second edit";
const roundNoteOf = (outcome: Outcome): string => (outcome.round === "second" ? ` (${SECOND_EDIT_NOTE})` : "");

/** How the second edit came to be, or why the report does not show it. Empty for a recipe with one edit. */
const secondEditLines = (outcome: Outcome): string[] => {
  if (outcome.round === "second") {
    return [`This is the second edit. The first edit had these problems, and the editor got them:\n${bullets(outcome.findings)}`];
  }
  return outcome.secondEditDropped ? ["A second edit exists. It stands worse than this one, so the pass does not use it."] : [];
};

const recipeBlock = (title: string, recipe: RevisedRecipe): string =>
  [
    `**${title}** (prep ${recipe.prepTimeMinutes} min, cook ${recipe.cookTimeMinutes} min, serves ${recipe.servings})`,
    `> ${recipe.description}`,
    bullets(recipe.ingredients.map(lineOf)),
    numbered(recipe.steps),
  ].join("\n\n");

const revisionDetail = (outcome: Outcome): string => {
  const { recipe, decision, revision, check, diff, tier } = outcome;
  if (decision === undefined || revision === undefined) return "";
  const checkLine =
    check === undefined
      ? "not checked yet"
      : `${check.verdict}${check.sameDish ? "" : ", not the same dish"}`;
  return [
    `### ${recipe.name}: ${tier ?? "not checked"}${roundNoteOf(outcome)}`,
    `Cuisine: ${recipe.cuisine} to ${decision.cuisine}. Check: ${checkLine}.`,
    ...secondEditLines(outcome),
    ...(outcome.reviewReasons.length > 0 ? [`Why a person reads it: ${outcome.reviewReasons.join("; ")}.`] : []),
    `Repairs that the assessment asked for:\n${bullets(decision.reasons)}`,
    `Changes of substance that the comparison found:\n${bullets(diff?.contentChanges ?? [])}`,
    `Changes that the editor declared:\n${bullets(revision.changes.map((change) => `${change.kind}: ${change.detail}`))}`,
    ...(revision.unresolved.length > 0 ? [`Not repaired:\n${bullets(revision.unresolved)}`] : []),
    ...(check !== undefined && check.problems.length > 0
      ? [`Problems that the check found:\n${bullets(check.problems.map((problem) => `${problem.kind}: ${problem.detail}`))}`]
      : []),
    ...(outcome.validationErrors.length > 0 ? [`The API refuses the revision:\n${bullets(outcome.validationErrors)}`] : []),
    ...(outcome.remainingExcluded.length > 0
      ? [`Excluded words in the revision: ${outcome.remainingExcluded.map((found) => `${found.term}${found.trace ? " (sauce or seasoning)" : ""}`).join(", ")}`]
      : []),
    recipeBlock("Before", recipe),
    recipeBlock("After", revision.recipe),
  ].join("\n\n");
};

const renderReport = (outcomes: readonly Outcome[], details: DetailLevel): string => {
  const sorted = [...outcomes].sort(byName);
  const decided = sorted.filter((outcome) => outcome.decision !== undefined);
  const withVerdict = (verdict: Decision["verdict"]): Outcome[] => decided.filter((outcome) => outcome.decision?.verdict === verdict);
  const removed = withVerdict("remove");
  const improved = withVerdict("improve");
  const kept = withVerdict("keep");
  const pending = sorted.filter((outcome) => outcome.pending !== undefined);
  const usage = sorted.reduce((total, outcome) => addUsage(total, outcome.usage), NO_USAGE);

  const excludedRows = decided.flatMap((outcome) => {
    const decision = outcome.decision;
    if (decision === undefined) return [];
    const rowsOf = (findings: readonly { ingredient: string; category: string; substitute: string }[], role: string): string[][] =>
      findings.map((found) => [outcome.recipe.name, found.ingredient, found.category, role, found.substitute]);
    return [
      ...rowsOf(decision.core, "core: remove the recipe"),
      ...rowsOf(decision.substitutions, "swappable"),
      ...rowsOf(decision.traces, "trace: the owner decides"),
      ...rowsOf(decision.dismissed, "dismissed: the owner allows it"),
      ...decision.scanOnly.map((found) => [
        outcome.recipe.name,
        found.term,
        found.category,
        `word scan only: the model did not report this ${found.trace ? "sauce" : "word"}`,
        "",
      ]),
    ];
  });

  const detailed = improved.filter(
    (outcome) => details === "all" || (details === "review" && outcome.tier !== "auto"),
  );

  return [
    "# Recipe quality pass",
    `Snapshot: \`${snapshotFile}\`. Model: \`${modelId}\`. Recipes in this run: ${sorted.length}.`,
    `Tokens of the stored answers: ${formatUsage(usage)}.`,

    "## Totals",
    tableOf(
      ["result", "recipes"],
      [
        ["remove", String(removed.length)],
        ["improve", String(improved.length)],
        ...countBy(improved, tierLabelOf).map(([key, count]) => [key, String(count)]),
        ["second edits in use", String(improved.filter((outcome) => outcome.round === "second").length)],
        ["second edits that stand worse than the first (not used)", String(improved.filter((outcome) => outcome.secondEditDropped).length)],
        ["keep as it is", String(kept.length)],
        ["cuisine changes", String(decided.filter((outcome) => outcome.decision?.cuisineChanged).length)],
        ["no answer yet", String(pending.length)],
      ],
    ),

    `## Remove (${removed.length})`,
    tableOf(
      ["recipe", "cuisine", "reasons", "summary"],
      removed.map((outcome) => [
        outcome.recipe.name,
        outcome.recipe.cuisine,
        (outcome.decision?.reasons ?? []).join("; "),
        outcome.assessment?.summary ?? "",
      ]),
    ),

    `## Improve (${improved.length})`,
    tableOf(
      ["recipe", "revision", "why a person reads it", "changes of substance", "check"],
      improved.map((outcome) => [
        outcome.recipe.name,
        outcome.tier === undefined ? `waits for ${outcome.pending ?? "check"}` : `${outcome.tier}${roundNoteOf(outcome)}`,
        outcome.reviewReasons.join("; "),
        (outcome.diff?.contentChanges ?? []).join("; "),
        outcome.check === undefined
          ? ""
          : [outcome.check.verdict, ...outcome.check.problems.map((problem) => `${problem.kind}: ${problem.detail}`)].join("; "),
      ]),
    ),

    `## Keep as it is (${kept.length})`,
    tableOf(["recipe", "summary"], kept.map((outcome) => [outcome.recipe.name, outcome.assessment?.summary ?? ""])),

    "## Excluded ingredients",
    tableOf(["recipe", "ingredient", "group", "role", "substitute"], excludedRows),

    "## Cuisines",
    tableOf(
      ["before", "after", "recipes"],
      countBy(decided, (outcome) => `${outcome.recipe.cuisine} | ${outcome.decision?.cuisine ?? ""}`).map(([key, count]) => [
        ...key.split(" | "),
        String(count),
      ]),
    ),

    ...(pending.length > 0
      ? [`## No answer yet (${pending.length})`, bullets(pending.map((outcome) => `${outcome.recipe.name}: run \`${outcome.pending}\``))]
      : []),

    ...(detailed.length > 0 ? [`## Revisions in full (${detailed.length})`, ...detailed.map(revisionDetail)] : []),
  ].join("\n\n");
};

// ---------------------------------------------------------------------------
// review.md: the revisions that a person reads, as changed lines only
// ---------------------------------------------------------------------------

const REVIEW_GROUP_TITLES: Readonly<Record<ReviewGroup, string>> = {
  check: "The check found a problem",
  substitution: "An ingredient was replaced",
  open: "The editor left a point open",
  substance: "Amounts or lines changed, and the check accepted",
};

interface ReviewEntry {
  readonly number: number;
  readonly group: ReviewGroup;
  readonly outcome: Outcome;
}

/** The revisions of tier `review`, in reading order, each with a number that a person can name. */
const reviewEntriesOf = (outcomes: readonly Outcome[]): ReviewEntry[] =>
  REVIEW_GROUPS.flatMap((group) =>
    [...outcomes]
      .sort(byName)
      .filter((outcome) => outcome.tier === "review" && outcome.reviewGroup === group)
      .map((outcome) => ({ group, outcome })),
  ).map((entry, index) => ({ ...entry, number: index + 1 }));

const diffBlock = (title: string, before: readonly string[], after: readonly string[]): string[] => {
  const { removed, added } = changedLinesOf(before, after);
  if (removed.length === 0 && added.length === 0) return [];
  return [`${title}\n\n\`\`\`diff\n${[...removed.map((line) => `- ${line}`), ...added.map((line) => `+ ${line}`)].join("\n")}\n\`\`\``];
};

const reviewEntry = ({ number, outcome }: ReviewEntry): string => {
  const { recipe, decision, revision, check } = outcome;
  if (decision === undefined || revision === undefined) return "";
  const after = revision.recipe;
  const numbersOf = (value: RevisedRecipe): string[] => [
    `prep ${value.prepTimeMinutes} min`,
    `cook ${value.cookTimeMinutes} min`,
    `serves ${value.servings}`,
  ];
  return [
    `### ${number}. ${recipe.name}${roundNoteOf(outcome)}`,
    `Why you read it: ${outcome.reviewReasons.join("; ")}.`,
    ...(outcome.secondEditDropped ? secondEditLines(outcome) : []),
    ...(decision.cuisineChanged ? [`Cuisine: ${recipe.cuisine} to ${decision.cuisine}.`] : []),
    ...diffBlock("Name", [recipe.name], [after.name]),
    ...diffBlock("Times and servings", numbersOf(recipe), numbersOf(after)),
    ...diffBlock("Description", [recipe.description], [after.description]),
    ...diffBlock("Ingredients", recipe.ingredients.map(lineOf), after.ingredients.map(lineOf)),
    ...diffBlock("Steps", recipe.steps, after.steps),
    ...(revision.changes.some(isSubstanceChange)
      ? [`The editor's reasons:\n${bullets(revision.changes.filter(isSubstanceChange).map((change) => `${change.kind}: ${change.detail}`))}`]
      : []),
    ...(check !== undefined && check.problems.length > 0
      ? [`The check:\n${bullets(check.problems.map((problem) => `${problem.kind}: ${problem.detail}`))}`]
      : []),
    ...(revision.unresolved.length > 0 ? [`Open:\n${bullets(revision.unresolved)}`] : []),
    ...(outcome.remainingExcluded.some((found) => !found.trace)
      ? [`Excluded words that remain: ${outcome.remainingExcluded.filter((found) => !found.trace).map((found) => found.term).join(", ")}`]
      : []),
  ].join("\n\n");
};

const renderReview = (entries: readonly ReviewEntry[]): string =>
  [
    "# Revisions to read",
    `${entries.length} revisions change more than wording. Each shows the lines that changed: \`-\` is the catalog now, \`+\` is the revision. To accept or refuse, name the numbers.`,
    tableOf(
      ["part", "revisions", "numbers"],
      REVIEW_GROUPS.map((group) => {
        const inGroup = entries.filter((entry) => entry.group === group);
        const first = inGroup[0]?.number;
        const last = inGroup[inGroup.length - 1]?.number;
        return [REVIEW_GROUP_TITLES[group], String(inGroup.length), first === undefined ? "" : `${first} to ${last ?? first}`];
      }),
    ),
    ...REVIEW_GROUPS.flatMap((group) => {
      const inGroup = entries.filter((entry) => entry.group === group);
      return inGroup.length === 0 ? [] : [`## ${REVIEW_GROUP_TITLES[group]} (${inGroup.length})`, ...inGroup.map(reviewEntry)];
    }),
  ].join("\n\n");

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

/** Reads a file that a person wrote: recipe id and text. Every id must be a recipe of the run. */
const readByHand = async (file: string | undefined, known: readonly CatalogRecipe[], what: string): Promise<Map<string, string>> => {
  if (file === undefined) return new Map();
  const entries = parseTextByRecipe(await readJson(file)) ?? fail(`${file}: not a JSON object of recipe id and ${what}`);
  const ids = new Set(known.map((recipe) => recipe.recipeId));
  const unknown = [...entries.keys()].filter((id) => !ids.has(id));
  return unknown.length > 0 ? fail(`${file}: the run has no recipe ${unknown.join(", ")}`) : entries;
};

const recipes = await selectRecipes(await readSnapshot(snapshotFile), options.ids);
const [removals, problems] = await Promise.all([
  readByHand(options.remove, recipes, "reason"),
  readByHand(options.problems, recipes, "problem"),
]);
const byHand: ByHand = { removals, problems };
await mkdir(outDirectory, { recursive: true });

/** The state of every recipe, from the answers on disk now. */
const loadOutcomes = async (): Promise<Outcome[]> => {
  const answers = await loadAllAnswers();
  return recipes.map((recipe) => outcomeOf(recipe, answers, byHand));
};
const jobsOf = (outcomes: readonly Outcome[], stage: keyof Jobs): Job[] =>
  outcomes.flatMap((outcome) => outcome.jobs[stage] ?? []);

if (stageName === "report") {
  const outcomes = await loadOutcomes();
  const reportFile = join(outDirectory, "report.md");
  const reviewFile = join(outDirectory, "review.md");
  const resultsFile = join(outDirectory, "results.json");
  const entries = reviewEntriesOf(outcomes);
  const reviewNumbers = new Map(entries.map((entry) => [entry.outcome.recipe.recipeId, entry.number]));
  const results = outcomes.map((outcome): RecipeResult => {
    const reviewNumber = reviewNumbers.get(outcome.recipe.recipeId);
    return { ...resultOf(outcome), ...(reviewNumber !== undefined && { reviewNumber }) };
  });
  await Promise.all([
    writeFile(reportFile, `${renderReport(outcomes, detailLevel)}\n`),
    writeFile(reviewFile, `${renderReview(entries)}\n`),
    writeJson(resultsFile, results),
  ]);
  for (const [action, count] of countBy(results, (result) => result.action)) console.log(`${action}: ${count}`);
  console.log(`Wrote ${reportFile}, ${reviewFile}, and ${resultsFile}`);
} else {
  const callTool = createToolCaller(
    new BedrockRuntimeClient({ maxAttempts: CLIENT_MAX_ATTEMPTS }),
    modelId,
    createRateLimiter(requestsPerMinute),
  );
  if (stageName === "assess") {
    await runStage(ASSESS, recipes.map(assessJobOf), callTool);
  } else if (stageName === "revise") {
    // A later stage reads the answers of the stage before it, so it works on the state that `report` shows.
    await runStage(REVISE, jobsOf(await loadOutcomes(), "revise"), callTool);
  } else if (stageName === "check") {
    // The request of the first edit, also when a second edit took its place.
    await runStage(CHECK, jobsOf(await loadOutcomes(), "check"), callTool);
  } else {
    await runStage(REPAIR, jobsOf(await loadOutcomes(), "repair"), callTool);
    // The second check reads the second edits, so the state is read again.
    await runStage(RECHECK, jobsOf(await loadOutcomes(), "recheck"), callTool);
  }
}
