import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import {
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
  TransactionCanceledException,
  TransactionConflictException,
  TransactWriteItemsCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler as createComment } from "../../functions/create-comment/index";
import { handler as deleteRecipe } from "../../functions/delete-recipe/index";
import { handler as putRating } from "../../functions/put-rating/index";
import {
  isTransactionConflict,
  retryOnTransactionConflict,
  TRANSACTION_CONFLICT_ATTEMPTS,
} from "../../functions/shared/transactions";
import { handler as updateRecipe } from "../../functions/update-recipe/index";
import {
  apiEvent,
  embeddingResponse,
  parseBody,
  setHandlerEnv,
  TEST_CLAIMS,
  TEST_USER_ID,
  TEST_UUID,
  validRecipe,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);
const bedrockMock = mockClient(BedrockRuntimeClient);

/** A transaction that DynamoDB cancelled, with one reason code per item. */
const canceled = (...codes: string[]): TransactionCanceledException =>
  new TransactionCanceledException({
    message: "Transaction cancelled",
    $metadata: {},
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

/** A plain write to an item that a transaction of another request holds. */
const conflict = (): TransactionConflictException =>
  new TransactionConflictException({
    message: "Transaction is ongoing for the item",
    $metadata: {},
  });

const recipePath = { pathParameters: { recipeId: TEST_UUID } };

beforeEach(() => {
  ddbMock.reset();
  bedrockMock.reset();
  setHandlerEnv();
  bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5, -0.25]));
  ddbMock.on(QueryCommand).resolves({ Items: [] });
  ddbMock.on(GetItemCommand).resolves({ Item: { recipeId: { S: TEST_UUID } } });
});

/**
 * A rating changes the recipe item in a transaction. While it runs, DynamoDB
 * refuses every other write to that item: a second rating, a comment (its
 * condition check reads the recipe item), an edit, a delete. Nothing is
 * written, so the same request succeeds a moment later. Without a retry the
 * person sees a 500 on a popular recipe.
 */
describe("isTransactionConflict", () => {
  it("is true for a cancelled transaction with a conflict on any item", () => {
    expect(isTransactionConflict(canceled("None", "TransactionConflict"))).toBe(true);
    expect(isTransactionConflict(canceled("TransactionConflict", "None"))).toBe(true);
  });

  it("is true for a plain write that met a transaction", () => {
    expect(isTransactionConflict(conflict())).toBe(true);
  });

  it("is false for a failed condition and for any other error", () => {
    expect(isTransactionConflict(canceled("ConditionalCheckFailed", "None"))).toBe(false);
    expect(isTransactionConflict(new Error("boom"))).toBe(false);
    expect(isTransactionConflict(undefined)).toBe(false);
  });
});

describe("retryOnTransactionConflict", () => {
  it("returns the result of the first write that meets no conflict", async () => {
    let calls = 0;
    const result = await retryOnTransactionConflict(async () => {
      calls += 1;
      if (calls < 3) throw conflict();
      return "written";
    });

    expect(result).toBe("written");
    expect(calls).toBe(3);
  });

  it("throws another error at once", async () => {
    let calls = 0;
    const write = retryOnTransactionConflict(async () => {
      calls += 1;
      throw new Error("boom");
    });

    await expect(write).rejects.toThrow("boom");
    expect(calls).toBe(1);
  });

  it("stops after the attempt limit and throws the conflict", async () => {
    let calls = 0;
    const write = retryOnTransactionConflict(async () => {
      calls += 1;
      throw conflict();
    });

    await expect(write).rejects.toBeInstanceOf(TransactionConflictException);
    expect(calls).toBe(TRANSACTION_CONFLICT_ATTEMPTS);
  });
});

describe("writes that meet a transaction of another request", () => {
  it("stores a rating after a conflict on the recipe item", async () => {
    ddbMock
      .on(TransactWriteItemsCommand)
      .rejectsOnce(canceled("None", "TransactionConflict"))
      .resolves({});

    const response = await putRating(
      apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: { rating: 4 } }),
    );

    expect(response.statusCode).toBe(200);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(2);
  });

  it("reads the totals again before the second rating attempt", async () => {
    // The other transaction can be a rating that changed the totals.
    ddbMock
      .on(TransactWriteItemsCommand)
      .rejectsOnce(canceled("None", "TransactionConflict"))
      .resolves({});

    await putRating(apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: { rating: 4 } }));

    // Two reads for each attempt: the caller's rating and the recipe totals.
    expect(ddbMock.commandCalls(GetItemCommand)).toHaveLength(4);
  });

  it("gives up on a rating after the attempt limit with the plain 500 body", async () => {
    ddbMock.on(TransactWriteItemsCommand).rejects(canceled("None", "TransactionConflict"));

    const response = await putRating(
      apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: { rating: 4 } }),
    );

    expect(response.statusCode).toBe(500);
    expect(parseBody(response.body)).toEqual({ error: "Internal server error" });
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(
      TRANSACTION_CONFLICT_ATTEMPTS,
    );
  });

  it("stores a comment once after a conflict on the recipe item", async () => {
    ddbMock
      .on(TransactWriteItemsCommand)
      .rejectsOnce(canceled("TransactionConflict", "None"))
      .resolves({});

    const response = await createComment(
      apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: { body: "Great with lime." } }),
    );

    expect(response.statusCode).toBe(201);
    const attempts = ddbMock
      .commandCalls(TransactWriteItemsCommand)
      .map((call) => call.args[0].input.TransactItems?.[1]?.Put?.Item?.sk?.S);
    expect(attempts).toHaveLength(2);
    // Both attempts carry the same comment id: a retry cannot store two comments.
    expect(attempts[0]).toBeDefined();
    expect(attempts[1]).toBe(attempts[0]);
    expect(parseBody(response.body).commentId).toBe(attempts[0]?.replace("COMMENT#", ""));
  });

  it("still answers 404 for a comment on a missing recipe, with no retry", async () => {
    ddbMock.on(TransactWriteItemsCommand).rejects(canceled("ConditionalCheckFailed", "None"));

    const response = await createComment(
      apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: { body: "Great with lime." } }),
    );

    expect(response.statusCode).toBe(404);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(1);
  });

  it("updates a recipe after a conflict with a rating transaction", async () => {
    ddbMock.on(UpdateItemCommand).rejectsOnce(conflict()).resolves({ Attributes: {} });

    const response = await updateRecipe(
      apiEvent({ ...recipePath, claims: TEST_CLAIMS, body: validRecipe }),
    );

    expect(response.statusCode).toBe(200);
    expect(ddbMock.commandCalls(UpdateItemCommand)).toHaveLength(2);
    // The embedding is computed once: only the write is repeated.
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(1);
  });

  it("deletes a recipe after a conflict with a rating transaction", async () => {
    ddbMock
      .on(DeleteItemCommand)
      .rejectsOnce(conflict())
      .resolves({ Attributes: { recipeId: { S: TEST_UUID }, ownerId: { S: TEST_USER_ID } } });

    const response = await deleteRecipe(apiEvent({ ...recipePath, claims: TEST_CLAIMS }));

    expect(response.statusCode).toBe(200);
  });
});
