import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { ADMIN_CALLER } from "../../functions/shared/caller";
import { updateRecipe } from "../../functions/update-recipe/core";
import { handler } from "../../functions/update-recipe/index";
import {
  apiEvent,
  embeddingResponse,
  OTHER_USER_ID,
  parseBody,
  setHandlerEnv,
  storedItem,
  TEST_CLAIMS,
  TEST_IMAGE_BUCKET_NAME,
  TEST_TABLE_NAME,
  TEST_USER_ID,
  TEST_UUID,
  validRecipe,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);
const bedrockMock = mockClient(BedrockRuntimeClient);
const s3Mock = mockClient(S3Client);

const OLD_IMAGE_KEY = `uploads/${TEST_USER_ID}/00000000-0000-4000-8000-000000000001.jpg`;
const NEW_IMAGE_KEY = `uploads/${TEST_USER_ID}/00000000-0000-4000-8000-000000000002.jpg`;

const conditionalFailure = (
  item?: ConditionalCheckFailedException["Item"],
): ConditionalCheckFailedException =>
  new ConditionalCheckFailedException({
    message: "The conditional request failed",
    $metadata: {},
    ...(item && { Item: item }),
  });

// `null` means a request with no authorizer claims.
const update = (body: unknown = validRecipe, claims: Record<string, string> | null = TEST_CLAIMS) =>
  handler(
    apiEvent({ body, pathParameters: { recipeId: TEST_UUID }, ...(claims && { claims }) }),
  );

beforeEach(() => {
  ddbMock.reset();
  bedrockMock.reset();
  s3Mock.reset();
  setHandlerEnv();
  bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5, -0.25]));
});

describe("update-recipe handler", () => {
  it("updates with one conditional write that also checks the owner", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: {} });

    const response = await update();

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({ recipeId: TEST_UUID, message: "Recipe updated" });

    // The condition is the existence check and the owner check: no read first.
    expect(ddbMock.commandCalls(GetItemCommand)).toHaveLength(0);
    expect(ddbMock.commandCalls(PutItemCommand)).toHaveLength(0);
    const calls = ddbMock.commandCalls(UpdateItemCommand);
    expect(calls).toHaveLength(1);
    const input = calls[0]!.args[0].input;
    expect(input.TableName).toBe(TEST_TABLE_NAME);
    expect(input.Key).toEqual({ recipeId: { S: TEST_UUID } });
    expect(input.ConditionExpression).toBe("attribute_exists(recipeId) AND ownerId = :callerId");
    expect(input.ExpressionAttributeValues?.[":callerId"]).toEqual({ S: TEST_USER_ID });
    expect(input.ExpressionAttributeValues?.[":name"]).toEqual({ S: "Spicy Chicken Stew" });
    expect(input.ExpressionAttributeValues?.[":embedding"]).toEqual({
      L: [{ N: "0.5" }, { N: "-0.25" }],
    });
    expect(input.ExpressionAttributeValues?.[":updatedAt"]?.S).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(input.ReturnValuesOnConditionCheckFailure).toBe("ALL_OLD");
  });

  it("keeps the owner, the creation time, and the ratings", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: {} });

    await update();

    const input = ddbMock.commandCalls(UpdateItemCommand)[0]!.args[0].input;
    const written = Object.values(input.ExpressionAttributeNames ?? {});
    // None of these appears in a SET or REMOVE clause.
    for (const kept of ["ownerId", "ownerName", "createdAt", "ratingSum", "ratingCount", "recipeId"]) {
      expect(written).not.toContain(kept);
    }
  });

  it("removes the image attribute when the request has no imageKey", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: {} });

    await update();

    const input = ddbMock.commandCalls(UpdateItemCommand)[0]!.args[0].input;
    expect(input.UpdateExpression).toMatch(/REMOVE #imageKey$/);
    expect(input.ExpressionAttributeValues).not.toHaveProperty(":imageKey");
  });

  it("deletes the old image object when the image changes", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: { imageKey: { S: OLD_IMAGE_KEY } } });
    s3Mock.on(DeleteObjectCommand).resolves({});

    const response = await update({ ...validRecipe, imageKey: NEW_IMAGE_KEY });

    expect(response.statusCode).toBe(200);
    const input = ddbMock.commandCalls(UpdateItemCommand)[0]!.args[0].input;
    expect(input.ExpressionAttributeValues?.[":imageKey"]).toEqual({ S: NEW_IMAGE_KEY });
    const deletes = s3Mock.commandCalls(DeleteObjectCommand);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.args[0].input).toEqual({ Bucket: TEST_IMAGE_BUCKET_NAME, Key: OLD_IMAGE_KEY });
  });

  it("keeps the image object when the image does not change", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: { imageKey: { S: OLD_IMAGE_KEY } } });

    await update({ ...validRecipe, imageKey: OLD_IMAGE_KEY });

    expect(s3Mock.commandCalls(DeleteObjectCommand)).toHaveLength(0);
  });

  it("still succeeds when the old image cannot be deleted", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: { imageKey: { S: OLD_IMAGE_KEY } } });
    s3Mock.on(DeleteObjectCommand).rejects(new Error("s3 is down"));

    const response = await update({ ...validRecipe, imageKey: NEW_IMAGE_KEY });

    expect(response.statusCode).toBe(200);
  });

  it("returns 404 when the condition fails and no item exists", async () => {
    ddbMock.on(UpdateItemCommand).rejects(conditionalFailure());

    const response = await update();

    expect(response.statusCode).toBe(404);
    expect(parseBody(response.body).error).toBe("Recipe not found");
  });

  it("returns 403 when the condition fails on a recipe of another owner", async () => {
    ddbMock.on(UpdateItemCommand).rejects(
      conditionalFailure({
        ...storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"),
        ownerId: { S: OTHER_USER_ID },
      }),
    );

    const response = await update();

    expect(response.statusCode).toBe(403);
    expect(parseBody(response.body).error).toBe("Only the owner can change this recipe");
  });

  it("rejects an image that another user uploaded", async () => {
    const response = await update({
      ...validRecipe,
      imageKey: `uploads/${OTHER_USER_ID}/${TEST_UUID}.png`,
    });

    expect(response.statusCode).toBe(400);
    expect(ddbMock.commandCalls(UpdateItemCommand)).toHaveLength(0);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await update(validRecipe, null);
    expect(response.statusCode).toBe(401);
    expect(ddbMock.commandCalls(UpdateItemCommand)).toHaveLength(0);
  });

  it("rejects a recipeId that is not a UUID", async () => {
    const response = await handler(
      apiEvent({ body: validRecipe, pathParameters: { recipeId: "nope" }, claims: TEST_CLAIMS }),
    );
    expect(response.statusCode).toBe(400);
  });

  it("returns the sanitized 500 body when the write fails unexpectedly", async () => {
    ddbMock.on(UpdateItemCommand).rejects(new Error("throttled at shard 7"));

    const response = await update();

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
  });
});

describe("updateRecipe as the admin caller", () => {
  it("checks only that the recipe exists", async () => {
    ddbMock.on(UpdateItemCommand).resolves({ Attributes: {} });

    const result = await updateRecipe(TEST_UUID, validRecipe, ADMIN_CALLER);

    expect(result.ok).toBe(true);
    const input = ddbMock.commandCalls(UpdateItemCommand)[0]!.args[0].input;
    expect(input.ConditionExpression).toBe("attribute_exists(recipeId)");
    expect(input.ExpressionAttributeValues).not.toHaveProperty(":callerId");
  });
});
