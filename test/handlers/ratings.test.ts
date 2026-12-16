import {
  DynamoDBClient,
  GetItemCommand,
  TransactionCanceledException,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler as getHandler } from "../../functions/get-rating/index";
import { handler as putHandler } from "../../functions/put-rating/index";
import {
  apiEvent,
  parseBody,
  setHandlerEnv,
  TEST_CLAIMS,
  TEST_COMMUNITY_TABLE_NAME,
  TEST_TABLE_NAME,
  TEST_USER_ID,
  TEST_UUID,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);

const RATING_KEY = { pk: { S: `RECIPE#${TEST_UUID}` }, sk: { S: `RATING#${TEST_USER_ID}` } };

const canceled = (...codes: string[]): TransactionCanceledException =>
  new TransactionCanceledException({
    message: "Transaction cancelled",
    $metadata: {},
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

/** Stored state before the request: the caller's rating and the recipe totals. */
const given = (state: { myRating?: number; totals?: { sum: number; count: number } | null }) => {
  ddbMock.on(GetItemCommand, { TableName: TEST_COMMUNITY_TABLE_NAME }).resolves(
    state.myRating === undefined ? {} : { Item: { ...RATING_KEY, rating: { N: String(state.myRating) } } },
  );
  ddbMock.on(GetItemCommand, { TableName: TEST_TABLE_NAME }).resolves(
    state.totals === null
      ? {}
      : {
          Item: {
            recipeId: { S: TEST_UUID },
            ...(state.totals && {
              ratingSum: { N: String(state.totals.sum) },
              ratingCount: { N: String(state.totals.count) },
            }),
          },
        },
  );
};

const rate = (body: unknown, claims: Record<string, string> | null = TEST_CLAIMS) =>
  putHandler(apiEvent({ body, pathParameters: { recipeId: TEST_UUID }, ...(claims && { claims }) }));

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
  ddbMock.on(TransactWriteItemsCommand).resolves({});
});

describe("put-rating handler", () => {
  it("stores a first rating and adds it to the recipe totals in one transaction", async () => {
    given({ totals: { sum: 9, count: 2 } });

    const response = await rate({ rating: 3 });

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({
      recipeId: TEST_UUID,
      rating: 3,
      ratingCount: 3,
      ratingAverage: 4,
    });

    const [put, update] =
      ddbMock.commandCalls(TransactWriteItemsCommand)[0]!.args[0].input.TransactItems ?? [];
    expect(put?.Put?.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(put?.Put?.Item).toMatchObject({ ...RATING_KEY, rating: { N: "3" } });
    // A first rating must not overwrite a rating that a parallel request wrote.
    expect(put?.Put?.ConditionExpression).toBe("attribute_not_exists(pk)");
    expect(update?.Update).toMatchObject({
      TableName: TEST_TABLE_NAME,
      Key: { recipeId: { S: TEST_UUID } },
      UpdateExpression: "ADD ratingSum :sumDelta, ratingCount :countDelta",
      ConditionExpression: "attribute_exists(recipeId)",
      ExpressionAttributeValues: { ":sumDelta": { N: "3" }, ":countDelta": { N: "1" } },
    });
  });

  it("replaces an earlier rating: the count stays and the sum moves by the difference", async () => {
    given({ myRating: 5, totals: { sum: 9, count: 2 } });

    const response = await rate({ rating: 2 });

    expect(parseBody(response.body)).toEqual({
      recipeId: TEST_UUID,
      rating: 2,
      ratingCount: 2,
      ratingAverage: 3,
    });
    const [put, update] =
      ddbMock.commandCalls(TransactWriteItemsCommand)[0]!.args[0].input.TransactItems ?? [];
    // The write holds only if the stored rating is still the one that was read.
    expect(put?.Put?.ConditionExpression).toBe("rating = :previous");
    expect(put?.Put?.ExpressionAttributeValues).toEqual({ ":previous": { N: "5" } });
    expect(update?.Update?.ExpressionAttributeValues).toEqual({
      ":sumDelta": { N: "-3" },
      ":countDelta": { N: "0" },
    });
  });

  it("writes nothing when the rating does not change", async () => {
    given({ myRating: 4, totals: { sum: 9, count: 2 } });

    const response = await rate({ rating: 4 });

    expect(parseBody(response.body)).toEqual({
      recipeId: TEST_UUID,
      rating: 4,
      ratingCount: 2,
      ratingAverage: 4.5,
    });
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(0);
  });

  it("rates a recipe that was stored before ratings existed", async () => {
    given({ totals: undefined });

    const response = await rate({ rating: 5 });

    expect(parseBody(response.body)).toMatchObject({ ratingCount: 1, ratingAverage: 5 });
  });

  it("returns 404 when the recipe does not exist, with no write", async () => {
    given({ totals: null });

    const response = await rate({ rating: 5 });

    expect(response.statusCode).toBe(404);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(0);
  });

  it("returns 404 when the recipe is deleted between the read and the write", async () => {
    given({ totals: { sum: 0, count: 0 } });
    ddbMock.on(TransactWriteItemsCommand).rejects(canceled("None", "ConditionalCheckFailed"));

    const response = await rate({ rating: 5 });

    expect(response.statusCode).toBe(404);
  });

  it("reads again and retries when a parallel request changed the caller's rating", async () => {
    given({ totals: { sum: 9, count: 2 } });
    ddbMock
      .on(TransactWriteItemsCommand)
      .rejectsOnce(canceled("ConditionalCheckFailed", "None"))
      .resolves({});

    const response = await rate({ rating: 3 });

    expect(response.statusCode).toBe(200);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(2);
  });

  it("rejects a rating outside 1-5 and a non-integer rating with 400", async () => {
    for (const rating of [0, 6, 2.5, "5", undefined]) {
      const response = await rate({ rating });
      expect(response.statusCode, String(rating)).toBe(400);
    }
    expect(ddbMock.commandCalls(GetItemCommand)).toHaveLength(0);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await rate({ rating: 5 }, null);
    expect(response.statusCode).toBe(401);
  });

  it("returns the sanitized 500 body on unexpected errors", async () => {
    ddbMock.on(GetItemCommand).rejects(new Error("replica lag on node 2"));
    const response = await rate({ rating: 5 });
    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
  });
});

describe("get-rating handler", () => {
  const get = (claims: Record<string, string> | null = TEST_CLAIMS) =>
    getHandler(apiEvent({ pathParameters: { recipeId: TEST_UUID }, ...(claims && { claims }) }));

  it("returns the caller's rating", async () => {
    ddbMock.on(GetItemCommand).resolves({ Item: { ...RATING_KEY, rating: { N: "4" } } });

    const response = await get();

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({ recipeId: TEST_UUID, rating: 4 });
    const input = ddbMock.commandCalls(GetItemCommand)[0]!.args[0].input;
    expect(input.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(input.Key).toEqual(RATING_KEY);
  });

  it("returns no rating field when the caller has not rated the recipe", async () => {
    ddbMock.on(GetItemCommand).resolves({});
    const response = await get();
    expect(parseBody(response.body)).toEqual({ recipeId: TEST_UUID });
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await get(null);
    expect(response.statusCode).toBe(401);
  });

  it("rejects a recipeId that is not a UUID", async () => {
    const response = await getHandler(
      apiEvent({ pathParameters: { recipeId: "nope" }, claims: TEST_CLAIMS }),
    );
    expect(response.statusCode).toBe(400);
  });
});
