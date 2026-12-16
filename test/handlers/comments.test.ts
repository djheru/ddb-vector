import {
  ConditionalCheckFailedException,
  DeleteItemCommand,
  DynamoDBClient,
  QueryCommand,
  TransactionCanceledException,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler as createHandler } from "../../functions/create-comment/index";
import { handler as deleteHandler } from "../../functions/delete-comment/index";
import { handler as listHandler } from "../../functions/list-comments/index";
import { encodeCursor } from "../../functions/shared/pagination";
import {
  apiEvent,
  OTHER_USER_ID,
  parseBody,
  setHandlerEnv,
  TEST_CLAIMS,
  TEST_COMMUNITY_TABLE_NAME,
  TEST_TABLE_NAME,
  TEST_USER_ID,
  TEST_UUID,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);

const COMMENT_ID = "0193b3c4-5d6e-7f80-9a1b-2c3d4e5f6071";
const RECIPE_PK = `RECIPE#${TEST_UUID}`;

const commentItem = (commentId: string, body: string, authorId = TEST_USER_ID) => ({
  pk: { S: RECIPE_PK },
  sk: { S: `COMMENT#${commentId}` },
  commentId: { S: commentId },
  recipeId: { S: TEST_UUID },
  authorId: { S: authorId },
  authorName: { S: "Ada Cook" },
  body: { S: body },
  createdAt: { S: "2026-12-16T10:00:00.000Z" },
});

const canceled = (...codes: string[]): TransactionCanceledException =>
  new TransactionCanceledException({
    message: "Transaction cancelled",
    $metadata: {},
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

const conditionalFailure = (
  item?: ConditionalCheckFailedException["Item"],
): ConditionalCheckFailedException =>
  new ConditionalCheckFailedException({
    message: "The conditional request failed",
    $metadata: {},
    ...(item && { Item: item }),
  });

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
});

describe("list-comments handler", () => {
  it("returns the comments of the recipe, newest first, without the table keys", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [commentItem(COMMENT_ID, "Great with lime.")] });

    const response = await listHandler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({
      items: [
        {
          commentId: COMMENT_ID,
          recipeId: TEST_UUID,
          authorId: TEST_USER_ID,
          authorName: "Ada Cook",
          body: "Great with lime.",
          createdAt: "2026-12-16T10:00:00.000Z",
        },
      ],
    });

    const input = ddbMock.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(input.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(input.KeyConditionExpression).toBe("pk = :pk AND begins_with(sk, :prefix)");
    expect(input.ExpressionAttributeValues).toEqual({
      ":pk": { S: RECIPE_PK },
      ":prefix": { S: "COMMENT#" },
    });
    expect(input.ScanIndexForward).toBe(false);
    expect(input.Limit).toBe(20);
  });

  it("returns a nextCursor that round-trips into ExclusiveStartKey", async () => {
    const key = { pk: { S: RECIPE_PK }, sk: { S: `COMMENT#${COMMENT_ID}` } };
    ddbMock
      .on(QueryCommand)
      .resolves({ Items: [commentItem(COMMENT_ID, "First")], LastEvaluatedKey: key });

    const first = await listHandler(
      apiEvent({ pathParameters: { recipeId: TEST_UUID }, queryStringParameters: { pageSize: "1" } }),
    );
    const cursor = parseBody(first.body).nextCursor as string;
    expect(cursor).toBeDefined();

    await listHandler(
      apiEvent({ pathParameters: { recipeId: TEST_UUID }, queryStringParameters: { cursor } }),
    );
    expect(ddbMock.commandCalls(QueryCommand)[1]!.args[0].input.ExclusiveStartKey).toEqual(key);
  });

  it("rejects a cursor that belongs to another recipe or is not a comment key", async () => {
    for (const cursor of [
      encodeCursor({ pk: { S: "RECIPE#other" }, sk: { S: `COMMENT#${COMMENT_ID}` } }),
      encodeCursor({ pk: { S: RECIPE_PK }, sk: { S: `RATING#${TEST_USER_ID}` } }),
      "garbage",
    ]) {
      const response = await listHandler(
        apiEvent({ pathParameters: { recipeId: TEST_UUID }, queryStringParameters: { cursor } }),
      );
      expect(response.statusCode, cursor).toBe(400);
    }
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(0);
  });

  it("rejects a bad recipeId and a bad pageSize with 400", async () => {
    const badId = await listHandler(apiEvent({ pathParameters: { recipeId: "nope" } }));
    expect(badId.statusCode).toBe(400);
    const badSize = await listHandler(
      apiEvent({ pathParameters: { recipeId: TEST_UUID }, queryStringParameters: { pageSize: "99" } }),
    );
    expect(badSize.statusCode).toBe(400);
  });

  it("returns the sanitized 500 body on unexpected errors", async () => {
    ddbMock.on(QueryCommand).rejects(new Error("node 4 unreachable"));
    const response = await listHandler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));
    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
  });
});

describe("create-comment handler", () => {
  const create = (body: unknown, claims: Record<string, string> | null = TEST_CLAIMS) =>
    createHandler(
      apiEvent({ body, pathParameters: { recipeId: TEST_UUID }, ...(claims && { claims }) }),
    );

  it("stores the comment only if the recipe exists, in one transaction", async () => {
    ddbMock.on(TransactWriteItemsCommand).resolves({});

    const response = await create({ body: "  I added smoked paprika.  " });

    expect(response.statusCode).toBe(201);
    const comment = parseBody(response.body);
    expect(comment).toMatchObject({
      recipeId: TEST_UUID,
      authorId: TEST_USER_ID,
      authorName: "Ada Cook",
      body: "I added smoked paprika.",
    });
    expect((comment.commentId as string)[14]).toBe("7");
    expect(comment.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(comment).not.toHaveProperty("pk");

    const [check, put] =
      ddbMock.commandCalls(TransactWriteItemsCommand)[0]!.args[0].input.TransactItems ?? [];
    expect(check?.ConditionCheck).toEqual({
      TableName: TEST_TABLE_NAME,
      Key: { recipeId: { S: TEST_UUID } },
      ConditionExpression: "attribute_exists(recipeId)",
    });
    expect(put?.Put?.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(put?.Put?.Item).toMatchObject({
      pk: { S: RECIPE_PK },
      sk: { S: `COMMENT#${comment.commentId as string}` },
      body: { S: "I added smoked paprika." },
      authorId: { S: TEST_USER_ID },
    });
  });

  it("returns 404 when the recipe does not exist", async () => {
    ddbMock.on(TransactWriteItemsCommand).rejects(canceled("ConditionalCheckFailed", "None"));

    const response = await create({ body: "Nice." });

    expect(response.statusCode).toBe(404);
    expect(parseBody(response.body).error).toBe("Recipe not found");
  });

  it("rejects an empty, a blank, a too long, and a non-string body with 400", async () => {
    for (const body of ["", "   ", "x".repeat(2001), 42, undefined]) {
      const response = await create({ body });
      expect(response.statusCode, String(body).slice(0, 12)).toBe(400);
    }
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(0);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await create({ body: "Nice." }, null);
    expect(response.statusCode).toBe(401);
  });

  it("returns the sanitized 500 body when the transaction fails for another reason", async () => {
    ddbMock.on(TransactWriteItemsCommand).rejects(canceled("ThrottlingError", "None"));
    const response = await create({ body: "Nice." });
    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
  });
});

describe("delete-comment handler", () => {
  const remove = (claims: Record<string, string> | null = TEST_CLAIMS) =>
    deleteHandler(
      apiEvent({
        pathParameters: { recipeId: TEST_UUID, commentId: COMMENT_ID },
        ...(claims && { claims }),
      }),
    );

  it("deletes with one conditional write that checks the author", async () => {
    ddbMock.on(DeleteItemCommand).resolves({});

    const response = await remove();

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({ message: "Comment deleted" });
    const input = ddbMock.commandCalls(DeleteItemCommand)[0]!.args[0].input;
    expect(input.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(input.Key).toEqual({ pk: { S: RECIPE_PK }, sk: { S: `COMMENT#${COMMENT_ID}` } });
    expect(input.ConditionExpression).toBe("attribute_exists(pk) AND authorId = :callerId");
    expect(input.ExpressionAttributeValues).toEqual({ ":callerId": { S: TEST_USER_ID } });
    expect(input.ReturnValuesOnConditionCheckFailure).toBe("ALL_OLD");
  });

  it("returns 404 when the comment does not exist", async () => {
    ddbMock.on(DeleteItemCommand).rejects(conditionalFailure());
    const response = await remove();
    expect(response.statusCode).toBe(404);
    expect(parseBody(response.body).error).toBe("Comment not found");
  });

  it("returns 403 when another user wrote the comment", async () => {
    ddbMock
      .on(DeleteItemCommand)
      .rejects(conditionalFailure(commentItem(COMMENT_ID, "Mine", OTHER_USER_ID)));
    const response = await remove();
    expect(response.statusCode).toBe(403);
    expect(parseBody(response.body).error).toBe("Only the author can delete this comment");
  });

  it("rejects a commentId that is not a UUID", async () => {
    const response = await deleteHandler(
      apiEvent({ pathParameters: { recipeId: TEST_UUID, commentId: "nope" }, claims: TEST_CLAIMS }),
    );
    expect(response.statusCode).toBe(400);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await remove(null);
    expect(response.statusCode).toBe(401);
  });
});
