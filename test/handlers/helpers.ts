import type { InvokeModelCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import type { APIGatewayProxyEvent, AppSyncResolverEvent } from "aws-lambda";
import type { RecipeInput } from "../../functions/shared/types";

export const TEST_TABLE_NAME = "TestRecipes";
export const TEST_INDEX_NAME = "RecipeEmbeddingIndex";
export const TEST_LIST_INDEX_NAME = "RecipeListIndex";
export const TEST_MODEL_ID = "amazon.titan-embed-text-v2:0";
export const TEST_COMMUNITY_TABLE_NAME = "TestCommunity";
export const TEST_IMAGE_BUCKET_NAME = "test-recipe-images";
export const TEST_IMAGE_BASE_URL = "https://images.example.test";

/** Claims of the signed-in user, as the Cognito authorizer passes them on. */
export const TEST_USER_ID = "11111111-2222-4333-8444-555555555555";
export const OTHER_USER_ID = "99999999-8888-4777-8666-555555555555";
export const TEST_CLAIMS: Record<string, string> = {
  sub: TEST_USER_ID,
  name: "Ada Cook",
  email: "ada@example.com",
};

export const setHandlerEnv = (): void => {
  process.env.TABLE_NAME = TEST_TABLE_NAME;
  process.env.EMBEDDING_MODEL_ID = TEST_MODEL_ID;
  process.env.VECTOR_INDEX_NAME = TEST_INDEX_NAME;
  process.env.LIST_INDEX_NAME = TEST_LIST_INDEX_NAME;
  process.env.SIMILARITY_THRESHOLD = "0.3";
  process.env.COMMUNITY_TABLE_NAME = TEST_COMMUNITY_TABLE_NAME;
  process.env.IMAGE_BUCKET_NAME = TEST_IMAGE_BUCKET_NAME;
  process.env.IMAGE_BASE_URL = TEST_IMAGE_BASE_URL;
};

/** Minimal Bedrock InvokeModel response carrying an embedding payload. */
export const embeddingResponse = (
  embedding: number[],
): { body: InvokeModelCommandOutput["body"] } => ({
  body: new TextEncoder().encode(
    JSON.stringify({ embedding }),
  ) as unknown as InvokeModelCommandOutput["body"],
});

export const apiEvent = (input: {
  body?: unknown;
  rawBody?: string;
  pathParameters?: Record<string, string>;
  queryStringParameters?: Record<string, string>;
  /** Present on a request that passed the Cognito authorizer. */
  claims?: Record<string, string>;
}): APIGatewayProxyEvent =>
  ({
    body:
      input.rawBody !== undefined
        ? input.rawBody
        : input.body !== undefined
          ? JSON.stringify(input.body)
          : null,
    pathParameters: input.pathParameters ?? null,
    queryStringParameters: input.queryStringParameters ?? null,
    requestContext: input.claims ? { authorizer: { claims: input.claims } } : {},
  }) as unknown as APIGatewayProxyEvent;

/** Minimal AppSync resolver event: the lambdalith reads info + arguments. */
export const appSyncEvent = (
  parentTypeName: "Query" | "Mutation",
  fieldName: string,
  args: Record<string, unknown>,
): AppSyncResolverEvent<Record<string, unknown>> =>
  ({
    arguments: args,
    info: { parentTypeName, fieldName },
  }) as unknown as AppSyncResolverEvent<Record<string, unknown>>;

export const validRecipe: RecipeInput = {
  name: "Spicy Chicken Stew",
  cuisine: "mexican",
  dietary: ["gluten-free"],
  prepTimeMinutes: 15,
  cookTimeMinutes: 45,
  servings: 4,
  description: "A fiery, slow-simmered chicken stew with chipotle and tomatoes.",
  ingredients: [
    { name: "chicken thighs", amount: "600", unit: "g" },
    { name: "chipotle peppers", amount: "2", unit: "pieces" },
  ],
  steps: ["Brown the chicken thoroughly", "Simmer with chipotle and tomatoes for 45 minutes"],
};

export const TEST_UUID = "550e8400-e29b-41d4-a716-446655440000";

export const storedItem = (
  recipeId: string,
  name: string,
  cuisine: string,
): Record<string, AttributeValue> => ({
  recipeId: { S: recipeId },
  name: { S: name },
  cuisine: { S: cuisine },
  dietary: { L: [{ S: "gluten-free" }] },
  prepTimeMinutes: { N: "15" },
  cookTimeMinutes: { N: "45" },
  servings: { N: "4" },
  description: { S: "A fiery, slow-simmered chicken stew with chipotle and tomatoes." },
  ingredients: {
    L: [{ M: { name: { S: "chicken thighs" }, amount: { S: "600" }, unit: { S: "g" } } }],
  },
  steps: { L: [{ S: "Brown the chicken thoroughly" }] },
});

export const parseBody = (body: string): Record<string, unknown> =>
  JSON.parse(body) as Record<string, unknown>;
