import { DescribeTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { OnEventRequest } from "./on-event";

const dynamodb = new DynamoDBClient({});

export interface IsCompleteResponse {
  IsComplete: boolean;
}

export const handler = async (event: OnEventRequest): Promise<IsCompleteResponse> => {
  // This resource owns nothing, so a Delete has nothing to wait for.
  if (event.RequestType === "Delete") return { IsComplete: true };

  const { TableName, IndexName } = event.ResourceProperties;
  const output = await dynamodb.send(new DescribeTableCommand({ TableName }));
  const index = (output.Table?.VectorIndexes ?? []).find((entry) => entry.IndexName === IndexName);

  console.log(
    JSON.stringify({
      level: "info",
      msg: "vector index readiness poll",
      tableName: TableName,
      indexName: IndexName,
      indexStatus: index?.IndexStatus,
      backfilling: index?.Backfilling,
    }),
  );

  // The table status returns to ACTIVE while the index still builds, and
  // SearchVectors fails while the index backfills. The index is ready only
  // when its own status is ACTIVE and no backfill is in progress.
  return { IsComplete: index?.IndexStatus === "ACTIVE" && index.Backfilling !== true };
};
