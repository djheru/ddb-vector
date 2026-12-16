import {
  BatchWriteItemCommand,
  ConditionalCheckFailedException,
  DeleteItemCommand,
  DynamoDBClient,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { deleteRecipe } from "../../functions/delete-recipe/core";
import { handler } from "../../functions/delete-recipe/index";
import { ADMIN_CALLER } from "../../functions/shared/caller";
import {
  apiEvent,
  OTHER_USER_ID,
  parseBody,
  setHandlerEnv,
  storedItem,
  TEST_CLAIMS,
  TEST_COMMUNITY_TABLE_NAME,
  TEST_IMAGE_BUCKET_NAME,
  TEST_TABLE_NAME,
  TEST_USER_ID,
  TEST_UUID,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);
const s3Mock = mockClient(S3Client);

const IMAGE_KEY = `uploads/${TEST_USER_ID}/00000000-0000-4000-8000-000000000001.jpg`;
const ownedItem = {
  ...storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"),
  ownerId: { S: TEST_USER_ID },
  imageKey: { S: IMAGE_KEY },
};

const conditionalFailure = (
  item?: ConditionalCheckFailedException["Item"],
): ConditionalCheckFailedException =>
  new ConditionalCheckFailedException({
    message: "The conditional request failed",
    $metadata: {},
    ...(item && { Item: item }),
  });

// `null` means a request with no authorizer claims.
const remove = (claims: Record<string, string> | null = TEST_CLAIMS) =>
  handler(apiEvent({ pathParameters: { recipeId: TEST_UUID }, ...(claims && { claims }) }));

beforeEach(() => {
  ddbMock.reset();
  s3Mock.reset();
  setHandlerEnv();
  ddbMock.on(QueryCommand).resolves({ Items: [] });
  s3Mock.on(DeleteObjectCommand).resolves({});
});

describe("delete-recipe handler", () => {
  it("deletes with one conditional write that also checks the owner", async () => {
    ddbMock.on(DeleteItemCommand).resolves({ Attributes: ownedItem });

    const response = await remove();

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({ message: "Recipe deleted" });
    const recipeDelete = ddbMock
      .commandCalls(DeleteItemCommand)
      .map((call) => call.args[0].input)
      .find((input) => input.TableName === TEST_TABLE_NAME);
    expect(recipeDelete?.Key).toEqual({ recipeId: { S: TEST_UUID } });
    expect(recipeDelete?.ConditionExpression).toBe(
      "attribute_exists(recipeId) AND ownerId = :callerId",
    );
    expect(recipeDelete?.ExpressionAttributeValues).toEqual({ ":callerId": { S: TEST_USER_ID } });
    expect(recipeDelete?.ReturnValues).toBe("ALL_OLD");
    expect(recipeDelete?.ReturnValuesOnConditionCheckFailure).toBe("ALL_OLD");
  });

  it("removes the owner pointer, the image, the comments, and the ratings", async () => {
    ddbMock.on(DeleteItemCommand).resolves({ Attributes: ownedItem });
    ddbMock.on(QueryCommand).resolves({
      Items: [
        { pk: { S: `RECIPE#${TEST_UUID}` }, sk: { S: "COMMENT#a" } },
        { pk: { S: `RECIPE#${TEST_UUID}` }, sk: { S: `RATING#${OTHER_USER_ID}` } },
      ],
    });
    ddbMock.on(BatchWriteItemCommand).resolves({});

    const response = await remove();

    expect(response.statusCode).toBe(200);
    const pointerDelete = ddbMock
      .commandCalls(DeleteItemCommand)
      .map((call) => call.args[0].input)
      .find((input) => input.TableName === TEST_COMMUNITY_TABLE_NAME);
    expect(pointerDelete?.Key).toEqual({
      pk: { S: `USER#${TEST_USER_ID}` },
      sk: { S: `RECIPE#${TEST_UUID}` },
    });

    expect(s3Mock.commandCalls(DeleteObjectCommand)[0]!.args[0].input).toEqual({
      Bucket: TEST_IMAGE_BUCKET_NAME,
      Key: IMAGE_KEY,
    });

    const query = ddbMock.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(query.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(query.ExpressionAttributeValues).toEqual({ ":pk": { S: `RECIPE#${TEST_UUID}` } });
    const batch = ddbMock.commandCalls(BatchWriteItemCommand)[0]!.args[0].input;
    expect(batch.RequestItems?.[TEST_COMMUNITY_TABLE_NAME]).toEqual([
      { DeleteRequest: { Key: { pk: { S: `RECIPE#${TEST_UUID}` }, sk: { S: "COMMENT#a" } } } },
      {
        DeleteRequest: {
          Key: { pk: { S: `RECIPE#${TEST_UUID}` }, sk: { S: `RATING#${OTHER_USER_ID}` } },
        },
      },
    ]);
  });

  it("still returns 200 when the cleanup fails", async () => {
    ddbMock.on(DeleteItemCommand).resolves({ Attributes: ownedItem });
    ddbMock.on(QueryCommand).rejects(new Error("community table is throttled"));
    s3Mock.on(DeleteObjectCommand).rejects(new Error("s3 is down"));

    const response = await remove();

    expect(response.statusCode).toBe(200);
  });

  it("returns 404 when the condition fails and no item exists", async () => {
    ddbMock.on(DeleteItemCommand).rejects(conditionalFailure());

    const response = await remove();

    expect(response.statusCode).toBe(404);
    expect(parseBody(response.body).error).toBe("Recipe not found");
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(0);
  });

  it("returns 403 when the condition fails on a recipe of another owner", async () => {
    ddbMock
      .on(DeleteItemCommand)
      .rejects(conditionalFailure({ ...ownedItem, ownerId: { S: OTHER_USER_ID } }));

    const response = await remove();

    expect(response.statusCode).toBe(403);
    expect(parseBody(response.body).error).toBe("Only the owner can delete this recipe");
    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(0);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await remove(null);
    expect(response.statusCode).toBe(401);
    expect(ddbMock.commandCalls(DeleteItemCommand)).toHaveLength(0);
  });

  it("rejects a recipeId that is not a UUID", async () => {
    const response = await handler(
      apiEvent({ pathParameters: { recipeId: "nope" }, claims: TEST_CLAIMS }),
    );
    expect(response.statusCode).toBe(400);
  });

  it("returns the sanitized 500 body when the delete fails unexpectedly", async () => {
    ddbMock.on(DeleteItemCommand).rejects(new Error("internal failure on node 3"));

    const response = await remove();

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
  });
});

describe("deleteRecipe as the admin caller", () => {
  it("checks only that the recipe exists and skips the pointer of an ownerless recipe", async () => {
    ddbMock
      .on(DeleteItemCommand)
      .resolves({ Attributes: storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican") });

    const result = await deleteRecipe(TEST_UUID, ADMIN_CALLER);

    expect(result.ok).toBe(true);
    const deletes = ddbMock.commandCalls(DeleteItemCommand).map((call) => call.args[0].input);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.ConditionExpression).toBe("attribute_exists(recipeId)");
    expect(deletes[0]!.ExpressionAttributeValues).toBeUndefined();
    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(0);
  });
});
