/**
 * One model call of the quality pass: a system prompt, one message, and one
 * tool that the model must call. The input of that tool call is the answer.
 *
 * The call goes to Amazon Bedrock (the Converse API), so it needs AWS
 * credentials with `bedrock:InvokeModel` on the model and no API key.
 */
import { ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import type {
  BedrockRuntimeClient,
  ContentBlock,
  ConverseCommandOutput,
  Message,
  ToolInputSchema,
} from "@aws-sdk/client-bedrock-runtime";

/** A JSON Schema as the SDK takes it: plain objects and arrays, nothing read-only. */
export type JsonSchema = NonNullable<ToolInputSchema.JsonMember["json"]>;

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

export interface ToolRequest<Value> {
  readonly system: string;
  readonly user: string;
  readonly tool: ToolDefinition;
  /** The room for the answer. An answer that this limit cuts off gets one more call with twice the room. */
  readonly maxTokens: number;
  /** Reads the tool input. `undefined` when it does not have the agreed shape. */
  readonly parse: (input: unknown) => Value | undefined;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheWriteInputTokens: number;
}

export interface ToolAnswer<Value> {
  readonly value: Value;
  /** The tokens of every call that this answer needed. */
  readonly usage: Usage;
  /** The requests that went to the model, with the ones that the SDK repeated after a refusal. */
  readonly requests: number;
}

export type ToolCaller = <Value>(request: ToolRequest<Value>) => Promise<ToolAnswer<Value>>;

/** The model answered, and the answer cannot be used. */
export class ModelAnswerError extends Error {
  override readonly name = "ModelAnswerError";
}

export const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0 };

export const addUsage = (left: Usage, right: Usage): Usage => ({
  inputTokens: left.inputTokens + right.inputTokens,
  outputTokens: left.outputTokens + right.outputTokens,
  cacheReadInputTokens: left.cacheReadInputTokens + right.cacheReadInputTokens,
  cacheWriteInputTokens: left.cacheWriteInputTokens + right.cacheWriteInputTokens,
});

/** Resolves when the next call to the model can start. */
export type RateLimiter = () => Promise<void>;

interface RateLimiterClock {
  readonly now: () => number;
  readonly sleep: (milliseconds: number) => Promise<void>;
}

const MILLISECONDS_PER_MINUTE = 60_000;
const SYSTEM_CLOCK: RateLimiterClock = {
  now: Date.now,
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};
const NO_LIMIT: RateLimiter = () => Promise.resolve();

/**
 * Spaces the starts of the calls evenly. Bedrock counts requests per minute
 * for each model of an account, and a new account gets a small number. A
 * burst that the quota refuses costs more time than an even pace.
 */
export const createRateLimiter = (requestsPerMinute: number, clock: RateLimiterClock = SYSTEM_CLOCK): RateLimiter => {
  const interval = MILLISECONDS_PER_MINUTE / requestsPerMinute;
  let nextStart = 0;
  return async () => {
    const now = clock.now();
    const start = Math.max(now, nextStart);
    nextStart = start + interval;
    if (start > now) await clock.sleep(start - now);
  };
};

// The same recipe must get the same answer in a second run, as far as the model allows.
const TEMPERATURE = 0;
// One call, and one more with the reason when the tool input does not parse. A model that
// gives a wrong shape after it saw the reason has a prompt or schema problem that a third call does not repair.
const ANSWER_ATTEMPTS = 2;
const TOOL_USE = "tool_use";
const MAX_TOKENS = "max_tokens";
// An answer that the limit cut off gets one call with this many times the room. A limit fits
// the usual answer; the few long ones must not make every call of a stage start again.
const LONG_ANSWER_FACTOR = 2;
// Enough of a refused answer to see which field is wrong.
const SHOWN_ANSWER_CHARS = 1_200;

const usageOf = (output: ConverseCommandOutput): Usage => ({
  inputTokens: output.usage?.inputTokens ?? 0,
  outputTokens: output.usage?.outputTokens ?? 0,
  cacheReadInputTokens: output.usage?.cacheReadInputTokens ?? 0,
  cacheWriteInputTokens: output.usage?.cacheWriteInputTokens ?? 0,
});

const toolInputOf = (output: ConverseCommandOutput, toolName: string): unknown =>
  output.output?.message?.content?.find((block) => block.toolUse?.name === toolName)?.toolUse?.input;

const SHAPE_CORRECTION =
  "The tool input does not have the agreed shape. Send every field of the schema with its own type: " +
  "a list is a JSON array, not a string that holds JSON. A field with a fixed list of values takes " +
  "one of the values that the schema lists, and no other word: when no listed value fits an entry, " +
  "leave the entry out. Quote words of the recipe in single quotes, " +
  "with no double quote inside a text. Call the tool again with the corrected input.";

/**
 * The messages of the second request: the first message, the refused answer,
 * and the reason as the result of each tool call. The same request a second
 * time gets the same answer at temperature 0, so the model must see what was wrong.
 * When the answer holds no tool call there is nothing to answer, and the first request goes again.
 */
const correctionOf = (first: readonly Message[], output: ConverseCommandOutput): Message[] => {
  const refused = output.output?.message;
  const results = (refused?.content ?? []).flatMap((block): ContentBlock[] =>
    block.toolUse?.toolUseId === undefined
      ? []
      : [{ toolResult: { toolUseId: block.toolUse.toolUseId, status: "error", content: [{ text: SHAPE_CORRECTION }] } }],
  );
  return refused === undefined || results.length === 0 ? [...first] : [...first, refused, { role: "user", content: results }];
};

/**
 * Makes the function that calls one model. The SDK client repeats a throttled
 * call by its own rules; set `maxAttempts` on the client for a long run.
 */
export const createToolCaller =
  (client: BedrockRuntimeClient, modelId: string, rateLimiter: RateLimiter = NO_LIMIT): ToolCaller =>
  async <Value>(request: ToolRequest<Value>): Promise<ToolAnswer<Value>> => {
    const { system, user, tool, maxTokens, parse } = request;
    const firstMessages: Message[] = [{ role: "user", content: [{ text: user }] }];
    const command = (messages: Message[], room: number): ConverseCommand =>
      new ConverseCommand({
        modelId,
        // The cache point lets Bedrock keep the system prompt between calls
        // when the prompt is long enough for the model. It costs nothing when it is not.
        system: [{ text: system }, { cachePoint: { type: "default" } }],
        messages,
        toolConfig: {
          // No `strict` here. Schema enforcement by Bedrock stops a wrong shape, and in the
          // calibration of 2026-12-18 it also made the content of the answers worse: shorter
          // notes, and allowed ingredients reported as excluded. `correctionOf` handles a wrong shape.
          tools: [{ toolSpec: { name: tool.name, description: tool.description, inputSchema: { json: tool.inputSchema } } }],
          toolChoice: { tool: { name: tool.name } },
        },
        inferenceConfig: { maxTokens: room, temperature: TEMPERATURE },
      });

    let usage = NO_USAGE;
    let requests = 0;
    let refused = "";
    let messages = firstMessages;
    let room = maxTokens;
    const send = async (): Promise<ConverseCommandOutput> => {
      await rateLimiter();
      const output = await client.send(command(messages, room));
      usage = addUsage(usage, usageOf(output));
      requests += output.$metadata.attempts ?? 1;
      return output;
    };
    for (let attempt = 1; attempt <= ANSWER_ATTEMPTS; attempt += 1) {
      let output = await send();
      if (output.stopReason === MAX_TOKENS && room === maxTokens) {
        // The same limit stops at the same place, so the answer gets more room, one time.
        room = maxTokens * LONG_ANSWER_FACTOR;
        output = await send();
      }
      if (output.stopReason !== TOOL_USE) {
        throw new ModelAnswerError(`${tool.name}: the model stopped with ${output.stopReason ?? "no stop reason"}`);
      }
      const input = toolInputOf(output, tool.name);
      const value = parse(input);
      if (value !== undefined) return { value, usage, requests };
      // The end, not the start: a tool input starts with free text and ends with the fields that a guard refuses.
      refused = (JSON.stringify(input) ?? "no tool call").slice(-SHOWN_ANSWER_CHARS);
      messages = correctionOf(firstMessages, output);
    }
    throw new ModelAnswerError(
      `${tool.name}: the tool input did not have the agreed shape in ${ANSWER_ATTEMPTS} answers. The last one: ${refused}`,
    );
  };
