import { DescribeTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { DescribeTableCommandOutput, VectorIndexDescription } from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler as isComplete } from "../../custom-resources/vector-index-ready/is-complete";
import { handler as onEvent } from "../../custom-resources/vector-index-ready/on-event";
import type { OnEventRequest } from "../../custom-resources/vector-index-ready/on-event";

const ddbMock = mockClient(DynamoDBClient);

const TABLE_NAME = "Recipes";
const INDEX_NAME = "RecipeEmbeddingIndexV3";
const PHYSICAL_ID = `${TABLE_NAME}/${INDEX_NAME}`;

const request = (
  requestType: OnEventRequest["RequestType"],
  overrides: Partial<OnEventRequest> = {},
): OnEventRequest => ({
  RequestType: requestType,
  ResourceProperties: {
    ServiceToken: "arn:aws:lambda:us-east-1:111111111111:function:provider",
    TableName: TABLE_NAME,
    IndexName: INDEX_NAME,
  },
  ...overrides,
});

/** The table status is ACTIVE in every case: it does not show index readiness. */
const tableWith = (...indexes: VectorIndexDescription[]): Partial<DescribeTableCommandOutput> => ({
  Table: { TableName: TABLE_NAME, TableStatus: "ACTIVE", VectorIndexes: indexes },
});

beforeEach(() => {
  ddbMock.reset();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("vector index readiness: on-event", () => {
  it("names the resource after the table and the index on Create", async () => {
    expect(await onEvent(request("Create"))).toEqual({ PhysicalResourceId: PHYSICAL_ID });
  });

  it("returns a new physical id when an Update names a different index", async () => {
    const response = await onEvent(
      request("Update", { PhysicalResourceId: `${TABLE_NAME}/RecipeEmbeddingIndexV2` }),
    );

    expect(response).toEqual({ PhysicalResourceId: PHYSICAL_ID });
  });

  it("keeps the physical id on Delete, because the provider rejects a changed id", async () => {
    const response = await onEvent(request("Delete", { PhysicalResourceId: "an-older-id" }));

    expect(response).toEqual({ PhysicalResourceId: "an-older-id" });
  });

  it("never calls DynamoDB: the table resource owns the index", async () => {
    await onEvent(request("Create"));
    await onEvent(request("Update", { PhysicalResourceId: PHYSICAL_ID }));
    await onEvent(request("Delete", { PhysicalResourceId: PHYSICAL_ID }));

    expect(ddbMock.calls()).toHaveLength(0);
  });
});

describe("vector index readiness: is-complete", () => {
  it("is complete when the index is ACTIVE and reports no backfill", async () => {
    ddbMock.on(DescribeTableCommand).resolves(tableWith({ IndexName: INDEX_NAME, IndexStatus: "ACTIVE" }));

    expect(await isComplete(request("Create"))).toEqual({ IsComplete: true });
    expect(ddbMock.commandCalls(DescribeTableCommand)[0]!.args[0].input).toEqual({
      TableName: TABLE_NAME,
    });
  });

  it("is complete when the index is ACTIVE and the backfill has ended", async () => {
    ddbMock
      .on(DescribeTableCommand)
      .resolves(tableWith({ IndexName: INDEX_NAME, IndexStatus: "ACTIVE", Backfilling: false }));

    expect(await isComplete(request("Update"))).toEqual({ IsComplete: true });
  });

  it("is not complete while the index is CREATING", async () => {
    ddbMock
      .on(DescribeTableCommand)
      .resolves(tableWith({ IndexName: INDEX_NAME, IndexStatus: "CREATING", Backfilling: true }));

    expect(await isComplete(request("Create"))).toEqual({ IsComplete: false });
  });

  it("is not complete while an ACTIVE index still backfills", async () => {
    ddbMock
      .on(DescribeTableCommand)
      .resolves(tableWith({ IndexName: INDEX_NAME, IndexStatus: "ACTIVE", Backfilling: true }));

    expect(await isComplete(request("Create"))).toEqual({ IsComplete: false });
  });

  it("is not complete while the table does not list the index", async () => {
    ddbMock.on(DescribeTableCommand).resolves({ Table: { TableName: TABLE_NAME, TableStatus: "ACTIVE" } });

    expect(await isComplete(request("Create"))).toEqual({ IsComplete: false });
  });

  it("reads its own index only, not another ACTIVE index on the table", async () => {
    ddbMock.on(DescribeTableCommand).resolves(
      tableWith(
        { IndexName: "RecipeEmbeddingIndexV2", IndexStatus: "ACTIVE" },
        { IndexName: INDEX_NAME, IndexStatus: "CREATING", Backfilling: true },
      ),
    );

    expect(await isComplete(request("Create"))).toEqual({ IsComplete: false });
  });

  it("completes a Delete at once and does not call DynamoDB", async () => {
    expect(await isComplete(request("Delete", { PhysicalResourceId: PHYSICAL_ID }))).toEqual({
      IsComplete: true,
    });
    expect(ddbMock.calls()).toHaveLength(0);
  });

  it("throws when DescribeTable fails, so the deployment fails instead of waiting", async () => {
    ddbMock.on(DescribeTableCommand).rejects(new Error("AccessDeniedException"));

    await expect(isComplete(request("Create"))).rejects.toThrow("AccessDeniedException");
  });
});
