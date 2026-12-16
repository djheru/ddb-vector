import { BatchGetItemCommand, DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler } from "../../functions/list-recipes/index";
import { encodeCursor } from "../../functions/shared/pagination";
import {
  apiEvent,
  parseBody,
  setHandlerEnv,
  storedItem,
  TEST_TABLE_NAME,
  TEST_UUID,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);

const SECOND_UUID = "660e8400-e29b-41d4-a716-446655440111";

/** A list index entry: the query asks only for the table key. */
const indexEntry = (recipeId: string): Record<string, AttributeValue> => ({
  recipeId: { S: recipeId },
});

const lastEvaluatedKey = (recipeId: string, name: string): Record<string, AttributeValue> => ({
  recipeId: { S: recipeId },
  entityType: { S: "RECIPE" },
  name: { S: name },
});

interface ListBody {
  items: Record<string, unknown>[];
  nextCursor?: string;
}

const bodyOf = (body: string): ListBody => parseBody(body) as unknown as ListBody;

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
});

describe("list-recipes handler", () => {
  it("queries the list index for the page order and reads the items from the table", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [indexEntry(TEST_UUID)] });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: {
        [TEST_TABLE_NAME]: [
          {
            ...storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"),
            ratingSum: { N: "8" },
            ratingCount: { N: "2" },
          },
        ],
      },
    });

    const response = await handler(apiEvent({}));

    expect(response.statusCode).toBe(200);
    const body = bodyOf(response.body);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.recipeId).toBe(TEST_UUID);
    expect(body.items[0]!.ratingCount).toBe(2);
    expect(body.items[0]!.ratingAverage).toBe(4);
    expect(body.items[0]).not.toHaveProperty("ratingSum");
    expect(body.nextCursor).toBeUndefined();

    const query = ddbMock.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(query.IndexName).toBe("RecipeListIndex");
    expect(query.KeyConditionExpression).toBe("entityType = :entityType");
    expect(query.ExpressionAttributeValues).toEqual({ ":entityType": { S: "RECIPE" } });
    expect(query.ProjectionExpression).toBe("recipeId");
    expect(query.Limit).toBe(20);
    expect(query.ExclusiveStartKey).toBeUndefined();

    const batch = ddbMock.commandCalls(BatchGetItemCommand)[0]!.args[0].input;
    const request = batch.RequestItems?.[TEST_TABLE_NAME];
    expect(request?.Keys).toEqual([{ recipeId: { S: TEST_UUID } }]);
    // The read never loads the stored vector.
    expect(Object.values(request?.ExpressionAttributeNames ?? {})).not.toContain("embedding");
    expect(Object.values(request?.ExpressionAttributeNames ?? {})).toContain("ownerName");
  });

  it("returns the items in index order, whatever order the batch read returns", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [indexEntry(TEST_UUID), indexEntry(SECOND_UUID)] });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: {
        [TEST_TABLE_NAME]: [
          storedItem(SECOND_UUID, "Zucchini Fritters", "greek"),
          storedItem(TEST_UUID, "Apple Tart", "french"),
        ],
      },
    });

    const response = await handler(apiEvent({}));

    expect(bodyOf(response.body).items.map((item) => item.name)).toEqual([
      "Apple Tart",
      "Zucchini Fritters",
    ]);
  });

  it("reads unprocessed keys again", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [indexEntry(TEST_UUID), indexEntry(SECOND_UUID)] });
    ddbMock
      .on(BatchGetItemCommand)
      .resolvesOnce({
        Responses: { [TEST_TABLE_NAME]: [storedItem(TEST_UUID, "Apple Tart", "french")] },
        UnprocessedKeys: { [TEST_TABLE_NAME]: { Keys: [{ recipeId: { S: SECOND_UUID } }] } },
      })
      .resolvesOnce({
        Responses: { [TEST_TABLE_NAME]: [storedItem(SECOND_UUID, "Zucchini Fritters", "greek")] },
      });

    const response = await handler(apiEvent({}));

    expect(bodyOf(response.body).items).toHaveLength(2);
    const calls = ddbMock.commandCalls(BatchGetItemCommand);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.args[0].input.RequestItems?.[TEST_TABLE_NAME]?.Keys).toEqual([
      { recipeId: { S: SECOND_UUID } },
    ]);
  });

  it("leaves out a recipe that was deleted after the index query", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [indexEntry(TEST_UUID), indexEntry(SECOND_UUID)] });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: { [TEST_TABLE_NAME]: [storedItem(SECOND_UUID, "Zucchini Fritters", "greek")] },
    });

    const response = await handler(apiEvent({}));

    expect(bodyOf(response.body).items.map((item) => item.recipeId)).toEqual([SECOND_UUID]);
  });

  it("does not read the table for an empty page", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [] });

    const response = await handler(apiEvent({}));

    expect(bodyOf(response.body).items).toEqual([]);
    expect(ddbMock.commandCalls(BatchGetItemCommand)).toHaveLength(0);
  });

  it("returns a nextCursor that round-trips into ExclusiveStartKey", async () => {
    const key = lastEvaluatedKey(TEST_UUID, "Spicy Chicken Stew");
    ddbMock.on(QueryCommand).resolves({ Items: [indexEntry(TEST_UUID)], LastEvaluatedKey: key });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: { [TEST_TABLE_NAME]: [storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican")] },
    });

    const firstPage = await handler(apiEvent({ queryStringParameters: { pageSize: "1" } }));
    const cursor = bodyOf(firstPage.body).nextCursor;
    expect(cursor).toBeDefined();

    ddbMock.on(QueryCommand).resolves({ Items: [] });
    const secondPage = await handler(
      apiEvent({ queryStringParameters: { pageSize: "1", cursor: cursor! } }),
    );

    expect(secondPage.statusCode).toBe(200);
    const secondInput = ddbMock.commandCalls(QueryCommand)[1]!.args[0].input;
    expect(secondInput.ExclusiveStartKey).toEqual(key);
    expect(secondInput.Limit).toBe(1);
  });

  it("rejects out-of-range or non-integer pageSize with 400", async () => {
    for (const pageSize of ["0", "51", "abc", "2.5"]) {
      const response = await handler(apiEvent({ queryStringParameters: { pageSize } }));
      expect(response.statusCode, `pageSize=${pageSize}`).toBe(400);
    }
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(0);
  });

  it("rejects malformed and wrong-shaped cursors with 400", async () => {
    for (const cursor of [
      "!!!garbage!!!",
      encodeCursor({ anything: "else" }),
      encodeCursor({ recipeId: { S: "x" }, entityType: { S: "RECIPE" } }),
      encodeCursor([1, 2, 3]),
      // The right attributes, but a partition that the list never queries.
      encodeCursor({ recipeId: { S: "x" }, entityType: { S: "OTHER" }, name: { S: "y" } }),
    ]) {
      const response = await handler(apiEvent({ queryStringParameters: { cursor } }));
      expect(response.statusCode, `cursor=${cursor}`).toBe(400);
    }
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(0);
  });

  it("returns the sanitized 500 body on unexpected errors", async () => {
    ddbMock.on(QueryCommand).rejects(new Error("partition metadata leak"));

    const response = await handler(apiEvent({}));

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
    expect(response.body).not.toContain("partition");
  });
});
