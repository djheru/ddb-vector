import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { DynamoDBClient, SearchVectorsCommand } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "../../functions/search-recipes/index";
import {
  apiEvent,
  embeddingResponse,
  parseBody,
  setHandlerEnv,
  storedItem,
  TEST_IMAGE_BASE_URL,
  TEST_USER_ID,
  TEST_UUID,
} from "./helpers";

const ddbMock = mockClient(DynamoDBClient);
const bedrockMock = mockClient(BedrockRuntimeClient);

interface SearchResponseBody {
  query: string;
  cuisine?: string;
  nextCursor?: string;
  results: {
    recipeId: string;
    name: string;
    cuisine?: string;
    similarity: number;
    distance: number;
  }[];
}

const parseSearchBody = (body: string): SearchResponseBody =>
  JSON.parse(body) as SearchResponseBody;

/** Pool of results with strictly ascending scores, so ordering is deterministic. */
const pool = (size: number) =>
  Array.from({ length: size }, (_, index) => ({
    Item: storedItem(
      `650e8400-e29b-41d4-a716-4466554400${String(index).padStart(2, "0")}`,
      `Recipe ${index}`,
      "mexican",
    ),
    Score: 0.1 + index * 0.05,
  }));

beforeEach(() => {
  ddbMock.reset();
  bedrockMock.reset();
  setHandlerEnv();
  bedrockMock.on(InvokeModelCommand).resolves(embeddingResponse([0.1, 0.2, 0.3]));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("search-recipes handler", () => {
  it("converts a cosine distance of 0.15 into similarity 0.85 and returns both", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({
      SearchResults: [{ Item: storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"), Score: 0.15 }],
    });

    const response = await handler(apiEvent({ body: { query: "hot and hearty poultry dish" } }));

    expect(response.statusCode).toBe(200);
    const body = parseSearchBody(response.body);
    expect(body.results).toHaveLength(1);
    expect(body.results[0]!.similarity).toBe(0.85);
    expect(body.results[0]!.distance).toBe(0.15);
    expect(body.results[0]!.recipeId).toBe(TEST_UUID);
  });

  it("drops results whose similarity falls below SIMILARITY_THRESHOLD", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({
      SearchResults: [
        { Item: storedItem(TEST_UUID, "Close Match", "mexican"), Score: 0.15 },
        { Item: storedItem("650e8400-e29b-41d4-a716-446655440111", "Far Match", "italian"), Score: 0.8 },
      ],
    });

    const response = await handler(apiEvent({ body: { query: "stew" } }));

    const body = parseSearchBody(response.body);
    expect(body.results).toHaveLength(1);
    expect(body.results[0]!.name).toBe("Close Match");
  });

  it("always requests the engine's full candidate pool; topK is the page size", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    await handler(apiEvent({ body: { query: "stew" } }));
    await handler(apiEvent({ body: { query: "stew", topK: 3 } }));
    await handler(apiEvent({ body: { query: "stew", topK: 100 } }));

    for (const call of ddbMock.commandCalls(SearchVectorsCommand)) {
      expect(call.args[0].input.TopK).toBe(100);
    }
  });

  it("slices the pool to the clamped page size and reports nextCursor when more remain", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: pool(8) });

    const small = parseSearchBody(
      (await handler(apiEvent({ body: { query: "stew", topK: 3 } }))).body,
    );
    expect(small.results).toHaveLength(3);
    expect(small.nextCursor).toBeDefined();

    const wholePool = parseSearchBody(
      (await handler(apiEvent({ body: { query: "stew", topK: 8 } }))).body,
    );
    expect(wholePool.results).toHaveLength(8);
    expect(wholePool.nextCursor).toBeUndefined();

    const clampedLow = parseSearchBody(
      (await handler(apiEvent({ body: { query: "stew", topK: 0 } }))).body,
    );
    expect(clampedLow.results).toHaveLength(1);
  });

  it("pages through the pool with the returned cursor", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: pool(5) });

    const first = parseSearchBody(
      (await handler(apiEvent({ body: { query: "stew", topK: 2 } }))).body,
    );
    expect(first.results.map((result) => result.name)).toEqual(["Recipe 0", "Recipe 1"]);
    expect(first.nextCursor).toBeDefined();

    const second = parseSearchBody(
      (
        await handler(
          apiEvent({ body: { query: "stew", topK: 2, cursor: first.nextCursor } }),
        )
      ).body,
    );
    expect(second.results.map((result) => result.name)).toEqual(["Recipe 2", "Recipe 3"]);
    expect(second.nextCursor).toBeDefined();

    const third = parseSearchBody(
      (
        await handler(
          apiEvent({ body: { query: "stew", topK: 2, cursor: second.nextCursor } }),
        )
      ).body,
    );
    expect(third.results.map((result) => result.name)).toEqual(["Recipe 4"]);
    expect(third.nextCursor).toBeUndefined();
  });

  it("rejects a cursor issued for a different query or filter", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: pool(5) });

    const first = parseSearchBody(
      (await handler(apiEvent({ body: { query: "stew", topK: 2 } }))).body,
    );

    const differentQuery = await handler(
      apiEvent({ body: { query: "salad", topK: 2, cursor: first.nextCursor } }),
    );
    expect(differentQuery.statusCode).toBe(400);

    const differentFilter = await handler(
      apiEvent({
        body: { query: "stew", cuisine: "mexican", topK: 2, cursor: first.nextCursor },
      }),
    );
    expect(differentFilter.statusCode).toBe(400);
  });

  it("rejects malformed cursors with 400 before calling Bedrock", async () => {
    const response = await handler(
      apiEvent({ body: { query: "stew", cursor: "!!!garbage!!!" } }),
    );
    expect(response.statusCode).toBe(400);
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
  });

  it("projects exactly the stored attributes that a search result is built from", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    await handler(apiEvent({ body: { query: "stew" } }));

    const input = ddbMock.commandCalls(SearchVectorsCommand)[0]!.args[0].input;
    const names = input.ExpressionAttributeNames ?? {};
    const placeholders = (input.ProjectionExpression ?? "").split(", ");
    // `name` is a DynamoDB reserved word, so each attribute needs a `#` alias.
    // DynamoDB also rejects a declared name that no expression uses.
    expect([...placeholders].sort()).toEqual(Object.keys(names).sort());
    // ratingSum is read to compute ratingAverage. The embedding, the
    // ingredients, and the steps are never read.
    expect(placeholders.map((placeholder) => names[placeholder]).sort()).toEqual(
      [
        "recipeId",
        "name",
        "cuisine",
        "description",
        "dietary",
        "prepTimeMinutes",
        "cookTimeMinutes",
        "servings",
        "imageKey",
        "ownerName",
        "ratingCount",
        "ratingSum",
      ].sort(),
    );
  });

  it("returns every stored field of the projection, and only the documented fields", async () => {
    const imageKey = `uploads/${TEST_USER_ID}/${TEST_UUID}.jpg`;
    ddbMock.on(SearchVectorsCommand).resolves({
      SearchResults: [
        {
          Item: {
            ...storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"),
            imageKey: { S: imageKey },
            ownerName: { S: "Ada Cook" },
            ratingSum: { N: "9" },
            ratingCount: { N: "2" },
          },
          Score: 0.15,
        },
      ],
    });

    const response = await handler(apiEvent({ body: { query: "stew" } }));

    expect(parseBody(response.body).results).toEqual([
      {
        recipeId: TEST_UUID,
        name: "Spicy Chicken Stew",
        cuisine: "mexican",
        description: "A fiery, slow-simmered chicken stew with chipotle and tomatoes.",
        dietary: ["gluten-free"],
        prepTimeMinutes: 15,
        cookTimeMinutes: 45,
        servings: 4,
        imageKey,
        imageUrl: `${TEST_IMAGE_BASE_URL}/${imageKey}`,
        ownerName: "Ada Cook",
        ratingCount: 2,
        ratingAverage: 4.5,
        similarity: 0.85,
        distance: 0.15,
      },
    ]);
  });

  it("reports zero ratings and no image for a recipe that has neither", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({
      SearchResults: [{ Item: storedItem(TEST_UUID, "Spicy Chicken Stew", "mexican"), Score: 0.15 }],
    });

    const response = await handler(apiEvent({ body: { query: "stew" } }));

    const result = (parseBody(response.body).results as Record<string, unknown>[])[0]!;
    expect(result.ratingCount).toBe(0);
    for (const absent of ["ratingAverage", "imageKey", "imageUrl", "ownerName", "ratingSum"]) {
      expect(result, absent).not.toHaveProperty(absent);
    }
  });

  it("asks DynamoDB to report the vector search request bytes", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    await handler(apiEvent({ body: { query: "stew" } }));

    const input = ddbMock.commandCalls(SearchVectorsCommand)[0]!.args[0].input;
    expect(input.ReturnConsumedCapacity).toBe("TOTAL");
  });

  it("logs the vector search request bytes that DynamoDB reports", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    ddbMock.on(SearchVectorsCommand).resolves({
      SearchResults: [],
      ConsumedCapacity: { VectorSearchRequestBytes: 21733 },
    });

    await handler(apiEvent({ body: { query: "stew" } }));

    const entries = log.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(entries.find((entry) => entry.msg === "search complete")).toMatchObject({
      vectorSearchRequestBytes: 21733,
    });
  });

  it("sends SearchConditionExpression only when cuisine is provided", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    await handler(apiEvent({ body: { query: "stew" } }));
    await handler(apiEvent({ body: { query: "stew", cuisine: "mexican" } }));

    const calls = ddbMock.commandCalls(SearchVectorsCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.args[0].input.SearchConditionExpression).toBeUndefined();
    expect(calls[0]!.args[0].input.ExpressionAttributeValues).toBeUndefined();
    expect(calls[1]!.args[0].input.SearchConditionExpression).toBe("cuisine = :cuisine");
    expect(calls[1]!.args[0].input.ExpressionAttributeValues).toEqual({
      ":cuisine": { S: "mexican" },
    });
  });

  it("echoes cuisine in the response body when filtering", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    const response = await handler(
      apiEvent({ body: { query: "stew", cuisine: "mexican" } }),
    );

    const body = parseSearchBody(response.body);
    expect(body.cuisine).toBe("mexican");
    expect(body.results).toEqual([]);
  });

  it("sends one combined SearchConditionExpression for several filters", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    await handler(
      apiEvent({
        body: {
          query: "stew",
          cuisines: ["vietnamese", "thai"],
          maxPrepTimeMinutes: 15,
          maxCookTimeMinutes: 20,
          minServings: 4,
        },
      }),
    );

    const input = ddbMock.commandCalls(SearchVectorsCommand)[0]!.args[0].input;
    expect(input.SearchConditionExpression).toBe(
      "cuisine IN (:cuisine0, :cuisine1) AND prepTimeMinutes <= :maxPrepTimeMinutes AND cookTimeMinutes <= :maxCookTimeMinutes AND servings >= :minServings",
    );
    expect(input.ExpressionAttributeValues).toEqual({
      ":cuisine0": { S: "thai" },
      ":cuisine1": { S: "vietnamese" },
      ":maxPrepTimeMinutes": { N: "15" },
      ":maxCookTimeMinutes": { N: "20" },
      ":minServings": { N: "4" },
    });
  });

  it("returns each supplied filter, with lists normalized", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    const response = await handler(
      apiEvent({
        body: { query: "stew", excludeCuisines: ["thai", "greek", "thai"], maxPrepTimeMinutes: 0 },
      }),
    );

    expect(response.statusCode).toBe(200);
    expect(parseBody(response.body)).toEqual({
      query: "stew",
      excludeCuisines: ["greek", "thai"],
      maxPrepTimeMinutes: 0,
      results: [],
    });
  });

  it("rejects an invalid filter with 400 before calling Bedrock", async () => {
    const response = await handler(
      apiEvent({ body: { query: "stew", cuisine: "thai", cuisines: ["thai"] } }),
    );

    expect(response.statusCode).toBe(400);
    expect(parseBody(response.body)).toEqual({
      error: "Use only one of cuisine, cuisines, excludeCuisines",
    });
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
  });

  it("binds the cursor to the filters, independent of list order", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: pool(5) });
    const filters = { cuisines: ["thai", "mexican"], maxPrepTimeMinutes: 30 };

    const first = parseSearchBody(
      (await handler(apiEvent({ body: { query: "stew", topK: 2, ...filters } }))).body,
    );
    expect(first.nextCursor).toBeDefined();

    const reordered = await handler(
      apiEvent({
        body: {
          query: "stew",
          topK: 2,
          cuisines: ["mexican", "thai", "thai"],
          maxPrepTimeMinutes: 30,
          cursor: first.nextCursor,
        },
      }),
    );
    expect(reordered.statusCode).toBe(200);
    expect(parseSearchBody(reordered.body).results.map((result) => result.name)).toEqual([
      "Recipe 2",
      "Recipe 3",
    ]);

    const changed = await handler(
      apiEvent({
        body: { query: "stew", topK: 2, ...filters, maxPrepTimeMinutes: 31, cursor: first.nextCursor },
      }),
    );
    expect(changed.statusCode).toBe(400);

    const dropped = await handler(
      apiEvent({
        body: { query: "stew", topK: 2, cuisines: filters.cuisines, cursor: first.nextCursor },
      }),
    );
    expect(dropped.statusCode).toBe(400);
  });

  it("sorts results by similarity descending", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({
      SearchResults: [
        { Item: storedItem("650e8400-e29b-41d4-a716-446655440001", "Mid", "mexican"), Score: 0.3 },
        { Item: storedItem("650e8400-e29b-41d4-a716-446655440002", "Best", "mexican"), Score: 0.05 },
        { Item: storedItem("650e8400-e29b-41d4-a716-446655440003", "Worst", "mexican"), Score: 0.5 },
      ],
    });

    const response = await handler(apiEvent({ body: { query: "stew" } }));

    const body = parseSearchBody(response.body);
    expect(body.results.map((result) => result.name)).toEqual(["Best", "Mid", "Worst"]);
    expect(body.results.map((result) => result.similarity)).toEqual([0.95, 0.7, 0.5]);
  });

  it("embeds the query with the same request shape as write time", async () => {
    ddbMock.on(SearchVectorsCommand).resolves({ SearchResults: [] });

    await handler(apiEvent({ body: { query: "hearty stew" } }));

    const bedrockCalls = bedrockMock.commandCalls(InvokeModelCommand);
    expect(bedrockCalls).toHaveLength(1);
    expect(JSON.parse(bedrockCalls[0]!.args[0].input.body as string)).toEqual({
      inputText: "hearty stew",
      dimensions: 1024,
      normalize: true,
    });
  });

  it("rejects an out-of-contract query with 400", async () => {
    const response = await handler(apiEvent({ body: { query: "x".repeat(1001) } }));
    expect(response.statusCode).toBe(400);
    expect(bedrockMock.commandCalls(InvokeModelCommand)).toHaveLength(0);
  });

  it("maps Bedrock input-validation failures to 400", async () => {
    const validationError = new Error("input too long");
    validationError.name = "ValidationException";
    bedrockMock.on(InvokeModelCommand).rejects(validationError);

    const response = await handler(apiEvent({ body: { query: "stew" } }));

    expect(response.statusCode).toBe(400);
  });

  it("returns the sanitized 500 body on unexpected errors", async () => {
    ddbMock.on(SearchVectorsCommand).rejects(new Error("index shard 7 unavailable"));

    const response = await handler(apiEvent({ body: { query: "stew" } }));

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify({ error: "Internal server error" }));
    expect(response.body).not.toContain("shard");
  });
});
