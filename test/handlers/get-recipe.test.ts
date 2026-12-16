import { DynamoDBClient, GetItemCommand } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler } from "../../functions/get-recipe/index";
import {
  apiEvent,
  parseBody,
  setHandlerEnv,
  storedItem,
  TEST_IMAGE_BASE_URL,
  TEST_USER_ID,
  TEST_UUID,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
});

describe("get-recipe handler", () => {
  it("returns the recipe with the embedding field stripped", async () => {
    const item = {
      ...storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"),
      embedding: { L: [{ N: "0.5" }, { N: "-0.25" }] },
    };
    ddbMock.on(GetItemCommand).resolves({ Item: item });

    const response = await handler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));

    expect(response.statusCode).toBe(200);
    const body = parseBody(response.body);
    expect(body.recipeId).toBe(TEST_UUID);
    expect(body.name).toBe("Spicy Chicken Stew");
    expect(body).not.toHaveProperty("embedding");
    expect(response.body).not.toContain("embedding");
  });

  it("returns the owner, the image URL, and the rating summary", async () => {
    const imageKey = `uploads/${TEST_USER_ID}/${TEST_UUID}.jpg`;
    ddbMock.on(GetItemCommand).resolves({
      Item: {
        ...storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"),
        entityType: { S: "RECIPE" },
        ownerId: { S: TEST_USER_ID },
        ownerName: { S: "Ada Cook" },
        imageKey: { S: imageKey },
        ratingSum: { N: "13" },
        ratingCount: { N: "3" },
      },
    });

    const response = await handler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));

    const body = parseBody(response.body);
    expect(body.ownerId).toBe(TEST_USER_ID);
    expect(body.ownerName).toBe("Ada Cook");
    expect(body.imageUrl).toBe(`${TEST_IMAGE_BASE_URL}/${imageKey}`);
    expect(body.ratingCount).toBe(3);
    expect(body.ratingAverage).toBe(4.33);
    expect(body).not.toHaveProperty("ratingSum");
    expect(body).not.toHaveProperty("entityType");
  });

  it("reports zero ratings for a recipe that nobody rated", async () => {
    ddbMock
      .on(GetItemCommand)
      .resolves({ Item: storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican") });

    const response = await handler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));

    const body = parseBody(response.body);
    expect(body.ratingCount).toBe(0);
    expect(body).not.toHaveProperty("ratingAverage");
  });

  it("returns 404 when the item is absent", async () => {
    ddbMock.on(GetItemCommand).resolves({});

    const response = await handler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));

    expect(response.statusCode).toBe(404);
    expect(parseBody(response.body).error).toBe("Recipe not found");
  });

  it("rejects a non-UUID path parameter with 400", async () => {
    const response = await handler(apiEvent({ pathParameters: { recipeId: "not-a-uuid" } }));
    expect(response.statusCode).toBe(400);
    expect(ddbMock.commandCalls(GetItemCommand)).toHaveLength(0);
  });

  it("returns the sanitized 500 body on unexpected errors", async () => {
    ddbMock.on(GetItemCommand).rejects(new Error("internal table details leaked"));

    const response = await handler(apiEvent({ pathParameters: { recipeId: TEST_UUID } }));

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
    expect(response.body).not.toContain("leaked");
  });
});
