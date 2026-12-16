import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import {
  DynamoDBClient,
  PutItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { createRecipe } from "../../functions/create-recipe/core";
import { handler } from "../../functions/create-recipe/index";
import { ADMIN_CALLER } from "../../functions/shared/caller";
import {
  apiEvent,
  embeddingResponse,
  OTHER_USER_ID,
  parseBody,
  setHandlerEnv,
  TEST_CLAIMS,
  TEST_COMMUNITY_TABLE_NAME,
  TEST_TABLE_NAME,
  TEST_USER_ID,
  TEST_UUID,
  validRecipe,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);
const bedrockMock = mockClient(BedrockRuntimeClient);

beforeEach(() => {
  ddbMock.reset();
  bedrockMock.reset();
  setHandlerEnv();
});

describe("create-recipe handler", () => {
  it("writes the recipe and the owner pointer in one transaction", async () => {
    bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5, -0.25]));
    ddbMock.on(TransactWriteItemsCommand).resolves({});

    const response = await handler(apiEvent({ body: validRecipe, claims: TEST_CLAIMS }));

    expect(response.statusCode).toBe(201);
    const body = parseBody(response.body);
    expect(body.message).toBe("Recipe created");
    const recipeId = body.recipeId as string;
    expect(recipeId[14]).toBe("7");

    const calls = ddbMock.commandCalls(TransactWriteItemsCommand);
    expect(calls).toHaveLength(1);
    const [recipePut, pointerPut] = calls[0]!.args[0].input.TransactItems ?? [];

    expect(recipePut?.Put?.TableName).toBe(TEST_TABLE_NAME);
    expect(recipePut?.Put?.ConditionExpression).toBe("attribute_not_exists(recipeId)");
    const item = recipePut?.Put?.Item ?? {};
    expect(item.recipeId).toEqual({ S: recipeId });
    expect(item.embedding).toEqual({ L: [{ N: "0.5" }, { N: "-0.25" }] });
    expect(item.name).toEqual({ S: "Spicy Chicken Stew" });
    expect(item.ownerId).toEqual({ S: TEST_USER_ID });
    expect(item.ownerName).toEqual({ S: "Ada Cook" });
    expect(item.ratingCount).toEqual({ N: "0" });
    expect(item.ratingSum).toEqual({ N: "0" });
    expect(item.createdAt?.S).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(item.updatedAt).toEqual(item.createdAt);
    expect(item).not.toHaveProperty("imageKey");

    expect(pointerPut?.Put?.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(pointerPut?.Put?.Item).toMatchObject({
      pk: { S: `USER#${TEST_USER_ID}` },
      sk: { S: `RECIPE#${recipeId}` },
      recipeId: { S: recipeId },
    });
  });

  it("stores an image that the caller uploaded", async () => {
    bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5]));
    ddbMock.on(TransactWriteItemsCommand).resolves({});
    const imageKey = `uploads/${TEST_USER_ID}/${TEST_UUID}.jpg`;

    const response = await handler(
      apiEvent({ body: { ...validRecipe, imageKey }, claims: TEST_CLAIMS }),
    );

    expect(response.statusCode).toBe(201);
    const [recipePut] =
      ddbMock.commandCalls(TransactWriteItemsCommand)[0]!.args[0].input.TransactItems ?? [];
    expect(recipePut?.Put?.Item?.imageKey).toEqual({ S: imageKey });
  });

  it("rejects an image that another user uploaded, before calling Bedrock", async () => {
    const imageKey = `uploads/${OTHER_USER_ID}/${TEST_UUID}.jpg`;

    const response = await handler(
      apiEvent({ body: { ...validRecipe, imageKey }, claims: TEST_CLAIMS }),
    );

    expect(response.statusCode).toBe(400);
    expect(parseBody(response.body).error).toContain("imageKey");
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(0);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await handler(apiEvent({ body: validRecipe }));

    expect(response.statusCode).toBe(401);
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
  });

  it("rejects an invalid recipe with 400 before calling Bedrock", async () => {
    const { name: _name, ...missingName } = validRecipe;
    const response = await handler(apiEvent({ body: missingName, claims: TEST_CLAIMS }));

    expect(response.statusCode).toBe(400);
    expect(parseBody(response.body).error).toContain("name");
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(0);
  });

  it("rejects a malformed JSON body with 400", async () => {
    const response = await handler(apiEvent({ rawBody: "{not json", claims: TEST_CLAIMS }));
    expect(response.statusCode).toBe(400);
  });

  it("returns the sanitized 500 body when the write fails unexpectedly", async () => {
    bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5]));
    ddbMock
      .on(TransactWriteItemsCommand)
      .rejects(new Error("connection pool exhausted at 10.0.0.5"));

    const response = await handler(apiEvent({ body: validRecipe, claims: TEST_CLAIMS }));

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
    expect(response.body).not.toContain("connection pool");
  });

  it("maps a Bedrock validation failure to 400", async () => {
    const validationError = new Error("input too long");
    validationError.name = "ValidationException";
    bedrockMock.on(InvokeModelCommand).rejects(validationError);

    const response = await handler(apiEvent({ body: validRecipe, claims: TEST_CLAIMS }));

    expect(response.statusCode).toBe(400);
    expect(parseBody(response.body).error).toBe("Recipe text could not be embedded");
  });
});

describe("createRecipe as the admin caller", () => {
  it("writes one conditional put with no owner and no pointer", async () => {
    bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.5]));
    ddbMock.on(PutItemCommand).resolves({});

    const result = await createRecipe(validRecipe, ADMIN_CALLER);

    expect(result.ok).toBe(true);
    expect(ddbMock.commandCalls(TransactWriteItemsCommand)).toHaveLength(0);
    const calls = ddbMock.commandCalls(PutItemCommand);
    expect(calls).toHaveLength(1);
    const input = calls[0]!.args[0].input;
    expect(input.TableName).toBe(TEST_TABLE_NAME);
    expect(input.ConditionExpression).toBe("attribute_not_exists(recipeId)");
    expect(input.Item).not.toHaveProperty("ownerId");
    expect(input.Item).not.toHaveProperty("ownerName");
    expect(input.Item?.ratingCount).toEqual({ N: "0" });
  });
});
