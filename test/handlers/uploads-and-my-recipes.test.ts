import { BatchGetItemCommand, DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { handler as uploadHandler } from "../../functions/create-upload/index";
import { handler as myRecipesHandler } from "../../functions/list-my-recipes/index";
import { encodeCursor } from "../../functions/shared/pagination";
import { IMAGE_KEY_PATTERN } from "../../functions/shared/types";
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

const SECOND_UUID = "660e8400-e29b-41d4-a716-446655440111";
const USER_PK = `USER#${TEST_USER_ID}`;
const BYTES_PER_MEBIBYTE = 1024 * 1024;

beforeEach(() => {
  ddbMock.reset();
  setHandlerEnv();
  // The presigned POST is computed locally from these; no request leaves the process.
  process.env.AWS_REGION = "us-east-1";
  process.env.AWS_ACCESS_KEY_ID = "placeholder-access-key-id";
  process.env.AWS_SECRET_ACCESS_KEY = "example-secret-key-for-local-signing-only";
  delete process.env.AWS_SESSION_TOKEN;
  delete process.env.AWS_PROFILE;
});

describe("create-upload handler", () => {
  const request = (body: unknown, claims: Record<string, string> | null = TEST_CLAIMS) =>
    uploadHandler(apiEvent({ body, ...(claims && { claims }) }));

  const decodePolicy = (fields: Record<string, string>): { conditions: unknown[] } =>
    JSON.parse(Buffer.from(fields.Policy ?? "", "base64").toString("utf8")) as {
      conditions: unknown[];
    };

  it("returns a presigned POST for a key in the caller's own folder", async () => {
    const response = await request({ contentType: "image/png" });

    expect(response.statusCode).toBe(201);
    const ticket = parseBody(response.body) as {
      imageKey: string;
      uploadUrl: string;
      fields: Record<string, string>;
      maxBytes: number;
      expiresInSeconds: number;
    };
    expect(ticket.imageKey).toMatch(IMAGE_KEY_PATTERN);
    expect(ticket.imageKey.startsWith(`uploads/${TEST_USER_ID}/`)).toBe(true);
    expect(ticket.imageKey.endsWith(".png")).toBe(true);
    expect(ticket.uploadUrl).toContain(TEST_IMAGE_BUCKET_NAME);
    expect(ticket.fields.key).toBe(ticket.imageKey);
    expect(ticket.fields["Content-Type"]).toBe("image/png");
    expect(ticket.maxBytes).toBe(5 * BYTES_PER_MEBIBYTE);
    expect(ticket.expiresInSeconds).toBe(300);
  });

  it("signs a policy that fixes the key, the content type, and the size limit", async () => {
    const response = await request({ contentType: "image/jpeg" });

    const ticket = parseBody(response.body) as { imageKey: string; fields: Record<string, string> };
    const { conditions } = decodePolicy(ticket.fields);
    expect(conditions).toContainEqual(["content-length-range", 1, 5 * BYTES_PER_MEBIBYTE]);
    expect(conditions).toContainEqual(["eq", "$Content-Type", "image/jpeg"]);
    expect(conditions).toContainEqual({ key: ticket.imageKey });
    expect(conditions).toContainEqual({ bucket: TEST_IMAGE_BUCKET_NAME });
  });

  it("gives each ticket a new key", async () => {
    const first = parseBody((await request({ contentType: "image/webp" })).body).imageKey;
    const second = parseBody((await request({ contentType: "image/webp" })).body).imageKey;
    expect(first).not.toBe(second);
  });

  it("rejects a content type that is not a supported image type", async () => {
    for (const contentType of ["image/gif", "text/html", "image/svg+xml", "", 7, undefined]) {
      const response = await request({ contentType });
      expect(response.statusCode, String(contentType)).toBe(400);
    }
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await request({ contentType: "image/png" }, null);
    expect(response.statusCode).toBe(401);
  });
});

describe("list-my-recipes handler", () => {
  const pointer = (recipeId: string) => ({
    pk: { S: USER_PK },
    sk: { S: `RECIPE#${recipeId}` },
    recipeId: { S: recipeId },
  });

  const list = (
    queryStringParameters?: Record<string, string>,
    claims: Record<string, string> | null = TEST_CLAIMS,
  ) =>
    myRecipesHandler(
      apiEvent({ ...(queryStringParameters && { queryStringParameters }), ...(claims && { claims }) }),
    );

  it("lists the caller's recipes newest first, read from the recipes table", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [pointer(SECOND_UUID), pointer(TEST_UUID)] });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: {
        [TEST_TABLE_NAME]: [
          storedItem(TEST_UUID, "Apple Tart", "french"),
          storedItem(SECOND_UUID, "Zucchini Fritters", "greek"),
        ],
      },
    });

    const response = await list();

    expect(response.statusCode).toBe(200);
    const body = parseBody(response.body) as { items: { name: string }[]; nextCursor?: string };
    expect(body.items.map((item) => item.name)).toEqual(["Zucchini Fritters", "Apple Tart"]);
    expect(body.nextCursor).toBeUndefined();

    const input = ddbMock.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(input.TableName).toBe(TEST_COMMUNITY_TABLE_NAME);
    expect(input.KeyConditionExpression).toBe("pk = :pk AND begins_with(sk, :prefix)");
    expect(input.ExpressionAttributeValues).toEqual({
      ":pk": { S: USER_PK },
      ":prefix": { S: "RECIPE#" },
    });
    expect(input.ScanIndexForward).toBe(false);
    expect(input.Limit).toBe(20);
  });

  it("leaves out a pointer whose recipe no longer exists", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [pointer(SECOND_UUID), pointer(TEST_UUID)] });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: { [TEST_TABLE_NAME]: [storedItem(TEST_UUID, "Apple Tart", "french")] },
    });

    const response = await list();

    const body = parseBody(response.body) as { items: { recipeId: string }[] };
    expect(body.items.map((item) => item.recipeId)).toEqual([TEST_UUID]);
  });

  it("returns an empty list, with no table read, for a user with no recipes", async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    const response = await list();
    expect(parseBody(response.body)).toEqual({ items: [] });
    expect(ddbMock.commandCalls(BatchGetItemCommand)).toHaveLength(0);
  });

  it("returns a nextCursor that round-trips into ExclusiveStartKey", async () => {
    const key = { pk: { S: USER_PK }, sk: { S: `RECIPE#${TEST_UUID}` } };
    ddbMock.on(QueryCommand).resolves({ Items: [pointer(TEST_UUID)], LastEvaluatedKey: key });
    ddbMock.on(BatchGetItemCommand).resolves({
      Responses: { [TEST_TABLE_NAME]: [storedItem(TEST_UUID, "Apple Tart", "french")] },
    });

    const first = await list({ pageSize: "1" });
    const cursor = parseBody(first.body).nextCursor as string;
    await list({ pageSize: "1", cursor });

    expect(ddbMock.commandCalls(QueryCommand)[1]!.args[0].input.ExclusiveStartKey).toEqual(key);
  });

  it("rejects a cursor that belongs to another user", async () => {
    const cursor = encodeCursor({
      pk: { S: `USER#${OTHER_USER_ID}` },
      sk: { S: `RECIPE#${TEST_UUID}` },
    });
    const response = await list({ cursor });
    expect(response.statusCode).toBe(400);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(0);
  });

  it("returns 401 for a request with no authorizer claims", async () => {
    const response = await list(undefined, null);
    expect(response.statusCode).toBe(401);
  });
});
