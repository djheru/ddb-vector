import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import type { ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { isRecord } from "../../functions/shared/types";
import { createRateLimiter, createToolCaller, ModelAnswerError } from "../../scripts/curation-model";
import type { ToolDefinition, ToolRequest } from "../../scripts/curation-model";

const bedrockMock = mockClient(BedrockRuntimeClient);
const MODEL_ID = "us.anthropic.claude-sonnet-4-6";

interface Count {
  readonly count: number;
}

const COUNT_TOOL: ToolDefinition = {
  name: "report_count",
  description: "Reports a count.",
  inputSchema: { type: "object", properties: { count: { type: "number" } }, required: ["count"] },
};

const parseCount = (value: unknown): Count | undefined =>
  isRecord(value) && typeof value.count === "number" ? { count: value.count } : undefined;

const request: ToolRequest<Count> = {
  system: "You count things.",
  user: "Count the onions: onion, onion.",
  tool: COUNT_TOOL,
  maxTokens: 200,
  parse: parseCount,
};

const answer = (input: unknown, overrides: Partial<ConverseCommandOutput> = {}): ConverseCommandOutput => ({
  $metadata: {},
  stopReason: "tool_use",
  output: {
    message: {
      role: "assistant",
      content: [{ toolUse: { toolUseId: "tool-1", name: COUNT_TOOL.name, input: input as never } }],
    },
  },
  usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150, cacheReadInputTokens: 100 },
  metrics: { latencyMs: 10 },
  ...overrides,
});

const callTool = createToolCaller(new BedrockRuntimeClient({ region: "us-east-1" }), MODEL_ID);

beforeEach(() => {
  bedrockMock.reset();
});

describe("createToolCaller", () => {
  it("returns the parsed tool input and the token usage", async () => {
    bedrockMock.on(ConverseCommand).resolves(answer({ count: 2 }));

    await expect(callTool(request)).resolves.toEqual({
      value: { count: 2 },
      usage: { inputTokens: 120, outputTokens: 30, cacheReadInputTokens: 100, cacheWriteInputTokens: 0 },
      requests: 1,
    });
  });

  it("counts every request, also the ones that the SDK repeated after a refusal", async () => {
    bedrockMock
      .on(ConverseCommand)
      .resolvesOnce(answer({ count: "two" }, { $metadata: { attempts: 3 } }))
      .resolves(answer({ count: 2 }, { $metadata: { attempts: 2 } }));

    await expect(callTool(request)).resolves.toMatchObject({ requests: 5 });
  });

  it("forces the one tool and sends the system prompt with temperature 0", async () => {
    bedrockMock.on(ConverseCommand).resolves(answer({ count: 2 }));

    await callTool(request);

    const input = bedrockMock.commandCalls(ConverseCommand)[0]?.args[0].input;
    expect(input?.modelId).toBe(MODEL_ID);
    expect(input?.system?.[0]).toEqual({ text: "You count things." });
    expect(input?.messages).toEqual([{ role: "user", content: [{ text: "Count the onions: onion, onion." }] }]);
    expect(input?.toolConfig?.toolChoice).toEqual({ tool: { name: "report_count" } });
    expect(input?.toolConfig?.tools?.[0]?.toolSpec?.inputSchema).toEqual({ json: COUNT_TOOL.inputSchema });
    // Schema enforcement by Bedrock made the answers worse in the calibration of 2026-12-18, so it stays off.
    expect(input?.toolConfig?.tools?.[0]?.toolSpec?.strict).toBeUndefined();
    expect(input?.inferenceConfig).toEqual({ maxTokens: 200, temperature: 0 });
  });

  it("asks one more time when the answer does not have the agreed shape, and adds the usage of both calls", async () => {
    bedrockMock.on(ConverseCommand).resolvesOnce(answer({ count: "two" })).resolves(answer({ count: 2 }));

    const result = await callTool(request);

    expect(result.value).toEqual({ count: 2 });
    expect(result.usage.inputTokens).toBe(240);
    expect(bedrockMock.commandCalls(ConverseCommand)).toHaveLength(2);
  });

  it("sends a refused answer back with the reason, so that the second answer can differ", async () => {
    bedrockMock.on(ConverseCommand).resolvesOnce(answer({ count: "two" })).resolves(answer({ count: 2 }));

    await callTool(request);

    const second = bedrockMock.commandCalls(ConverseCommand)[1]?.args[0].input.messages;
    expect(second).toHaveLength(3);
    expect(second?.[0]).toEqual({ role: "user", content: [{ text: "Count the onions: onion, onion." }] });
    expect(second?.[1]?.role).toBe("assistant");
    expect(second?.[1]?.content?.[0]?.toolUse?.input).toEqual({ count: "two" });
    const result = second?.[2]?.content?.[0]?.toolResult;
    expect(second?.[2]?.role).toBe("user");
    expect(result?.toolUseId).toBe("tool-1");
    expect(result?.status).toBe("error");
    expect(result?.content?.[0]?.text).toMatch(/JSON array/);
  });

  it("tells the model that a field with listed values takes one of them", async () => {
    bedrockMock.on(ConverseCommand).resolvesOnce(answer({ count: "two" })).resolves(answer({ count: 2 }));

    await callTool(request);

    const correction = bedrockMock.commandCalls(ConverseCommand)[1]?.args[0].input.messages?.[2]?.content?.[0]?.toolResult?.content?.[0]?.text;
    expect(correction).toMatch(/one of the values that the schema lists/);
  });

  it("repeats the plain request when the refused answer holds no tool call", async () => {
    bedrockMock
      .on(ConverseCommand)
      .resolvesOnce(answer(undefined, { output: { message: { role: "assistant", content: [{ text: "Two." }] } } }))
      .resolves(answer({ count: 2 }));

    await expect(callTool(request)).resolves.toMatchObject({ value: { count: 2 } });
    expect(bedrockMock.commandCalls(ConverseCommand)[1]?.args[0].input.messages).toHaveLength(1);
  });

  it("fails when the second answer does not have the agreed shape, and shows the answer", async () => {
    bedrockMock.on(ConverseCommand).resolves(answer({ count: "two" }));

    await expect(callTool(request)).rejects.toThrow(ModelAnswerError);
    await expect(callTool(request)).rejects.toThrow(/\{"count":"two"\}/);
    expect(bedrockMock.commandCalls(ConverseCommand)).toHaveLength(4);
  });

  it("waits for the rate limiter before each call to the model", async () => {
    bedrockMock.on(ConverseCommand).resolvesOnce(answer({ count: "two" })).resolves(answer({ count: 2 }));
    let waits = 0;
    const limited = createToolCaller(new BedrockRuntimeClient({ region: "us-east-1" }), MODEL_ID, async () => {
      waits += 1;
    });

    await limited(request);

    expect(waits).toBe(2);
  });

  it("asks one more time with twice the room when the model stops at the token limit", async () => {
    bedrockMock
      .on(ConverseCommand)
      .resolvesOnce(answer({ count: 2 }, { stopReason: "max_tokens" }))
      .resolves(answer({ count: 2 }));

    const result = await callTool(request);

    expect(result).toMatchObject({ value: { count: 2 }, requests: 2 });
    expect(result.usage.outputTokens).toBe(60);
    const limits = bedrockMock.commandCalls(ConverseCommand).map((call) => call.args[0].input.inferenceConfig?.maxTokens);
    expect(limits).toEqual([200, 400]);
  });

  it("sends the same messages in the call with more room", async () => {
    bedrockMock
      .on(ConverseCommand)
      .resolvesOnce(answer({ count: 2 }, { stopReason: "max_tokens" }))
      .resolves(answer({ count: 2 }));

    await callTool(request);

    const [first, second] = bedrockMock.commandCalls(ConverseCommand).map((call) => call.args[0].input.messages);
    expect(second).toEqual(first);
  });

  it("keeps the larger room for the call that corrects a wrong shape", async () => {
    bedrockMock
      .on(ConverseCommand)
      .resolvesOnce(answer({ count: 2 }, { stopReason: "max_tokens" }))
      .resolvesOnce(answer({ count: "two" }))
      .resolves(answer({ count: 2 }));

    await expect(callTool(request)).resolves.toMatchObject({ value: { count: 2 }, requests: 3 });
    const limits = bedrockMock.commandCalls(ConverseCommand).map((call) => call.args[0].input.inferenceConfig?.maxTokens);
    expect(limits).toEqual([200, 400, 400]);
  });

  it("fails when the answer with twice the room also stops at the token limit", async () => {
    bedrockMock.on(ConverseCommand).resolves(answer({ count: 2 }, { stopReason: "max_tokens" }));

    await expect(callTool(request)).rejects.toThrow(/max_tokens/);
    expect(bedrockMock.commandCalls(ConverseCommand)).toHaveLength(2);
  });

  it("fails when the answer holds no tool call", async () => {
    bedrockMock.on(ConverseCommand).resolves(
      answer(undefined, { output: { message: { role: "assistant", content: [{ text: "Two." }] } } }),
    );

    await expect(callTool(request)).rejects.toThrow(ModelAnswerError);
  });
});

describe("createRateLimiter", () => {
  const MINUTE_MS = 60_000;

  it("lets the first call start at once and spaces the next calls evenly", async () => {
    let clock = 1_000;
    const sleeps: number[] = [];
    const limiter = createRateLimiter(10, {
      now: () => clock,
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
      },
    });

    // Three calls ask at the same moment, as three workers of a pool do.
    await Promise.all([limiter(), limiter(), limiter()]);

    expect(sleeps).toEqual([MINUTE_MS / 10, (2 * MINUTE_MS) / 10]);
    clock += MINUTE_MS;
    await limiter();
    expect(sleeps).toHaveLength(2);
  });
});
