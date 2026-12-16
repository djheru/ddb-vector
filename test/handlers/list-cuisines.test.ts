import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "../../functions/list-cuisines/index";
import { apiEvent, parseBody, setHandlerEnv } from "./helpers";

const ddbMock = mockClient(DynamoDBClient);

const MINUTE_MS = 60_000;
/** Longer than the time that the function keeps one count in memory. */
const PAST_CACHE_MS = 10 * MINUTE_MS;

const entry = (cuisine: string): Record<string, AttributeValue> => ({ cuisine: { S: cuisine } });

interface CuisinesBody {
  items: { cuisine: string; count: number }[];
}

const bodyOf = (body: string): CuisinesBody => parseBody(body) as unknown as CuisinesBody;

let now = Date.parse("2026-12-16T12:00:00Z");

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
  // Each test starts with a count in memory that is too old to use.
  now += PAST_CACHE_MS;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterAll(() => {
  vi.useRealTimers();
});

describe("list-cuisines handler", () => {
  it("counts the recipes of each cuisine across every page of the list index", async () => {
    const pageKey = { recipeId: { S: "a" }, entityType: { S: "RECIPE" }, name: { S: "Lasagna" } };
    ddbMock
      .on(QueryCommand)
      .resolvesOnce({
        Items: [entry("italian"), entry("thai"), entry("italian")],
        LastEvaluatedKey: pageKey,
      })
      .resolvesOnce({ Items: [entry("french")] });

    const response = await handler(apiEvent({}));

    expect(response.statusCode).toBe(200);
    expect(bodyOf(response.body)).toEqual({
      items: [
        { cuisine: "french", count: 1 },
        { cuisine: "italian", count: 2 },
        { cuisine: "thai", count: 1 },
      ],
    });
    const queries = ddbMock.commandCalls(QueryCommand);
    expect(queries).toHaveLength(2);
    const first = queries[0]!.args[0].input;
    expect(first.IndexName).toBe("RecipeListIndex");
    expect(first.KeyConditionExpression).toBe("entityType = :entityType");
    expect(first.ExpressionAttributeValues).toEqual({ ":entityType": { S: "RECIPE" } });
    expect(first.ProjectionExpression).toBe("cuisine");
    expect(first.ExclusiveStartKey).toBeUndefined();
    expect(queries[1]!.args[0].input.ExclusiveStartKey).toEqual(pageKey);
  });

  it("returns an empty list for an empty catalog", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    const response = await handler(apiEvent({}));

    expect(response.statusCode).toBe(200);
    expect(bodyOf(response.body)).toEqual({ items: [] });
  });

  it("does not count an index entry that has no cuisine", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [entry("greek"), {}] });

    const response = await handler(apiEvent({}));

    expect(bodyOf(response.body).items).toEqual([{ cuisine: "greek", count: 1 }]);
  });

  it("answers from memory while the count is fresh", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [entry("greek")] });

    await handler(apiEvent({}));
    vi.setSystemTime(now + MINUTE_MS / 2);
    const second = await handler(apiEvent({}));

    expect(bodyOf(second.body).items).toEqual([{ cuisine: "greek", count: 1 }]);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(1);
  });

  it("counts again when the count in memory is old", async () => {
    ddbMock
      .on(QueryCommand)
      .resolvesOnce({ Items: [entry("greek")] })
      .resolvesOnce({ Items: [entry("greek"), entry("greek")] });

    await handler(apiEvent({}));
    vi.setSystemTime(now + 2 * MINUTE_MS);
    const second = await handler(apiEvent({}));

    expect(bodyOf(second.body).items).toEqual([{ cuisine: "greek", count: 2 }]);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(2);
  });

  it("returns the sanitized 500 body and keeps no failed count", async () => {
    ddbMock
      .on(QueryCommand)
      .rejectsOnce(new Error("partition metadata leak"))
      .resolvesOnce({ Items: [entry("greek")] });

    const failed = await handler(apiEvent({}));
    const retried = await handler(apiEvent({}));

    expect(failed.statusCode).toBe(500);
    expect(failed.body).toBe(JSON.stringify({ error: "Internal server error" }));
    expect(retried.statusCode).toBe(200);
    expect(bodyOf(retried.body).items).toEqual([{ cuisine: "greek", count: 1 }]);
  });
});
