import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import {
  COMMENT_SORT_PREFIX,
  COMMUNITY_KEY_FIELDS,
  recipePartition,
} from "../shared/community";
import { logInfo, requireEnv } from "../shared/http";
import { decodeStartKey, encodeCursor, parsePageSize } from "../shared/pagination";
import { success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { UUID_PATTERN } from "../shared/types";

const dynamodb = new DynamoDBClient({});

export interface CommentView {
  commentId: string;
  recipeId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

/** Names each response field, so the table keys never reach the client. */
export const toCommentView = (item: Record<string, unknown>): CommentView => ({
  commentId: item.commentId as string,
  recipeId: item.recipeId as string,
  authorId: item.authorId as string,
  authorName: item.authorName as string,
  body: item.body as string,
  createdAt: item.createdAt as string,
});

export interface ListCommentsParams {
  pageSize?: unknown;
  cursor?: unknown;
}

export interface ListCommentsOutput {
  items: CommentView[];
  nextCursor?: string;
}

export const listComments = async (
  recipeId: unknown,
  params: ListCommentsParams,
): Promise<CoreResult<ListCommentsOutput>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }
  const pageSize = parsePageSize(params.pageSize);
  if (!pageSize.ok) return pageSize;

  const partition = recipePartition(recipeId);
  let exclusiveStartKey: Record<string, AttributeValue> | undefined;
  if (params.cursor !== undefined) {
    const decoded = decodeStartKey(params.cursor, COMMUNITY_KEY_FIELDS);
    // A cursor is valid only for the recipe that it was issued for.
    if (
      !decoded ||
      decoded.pk?.S !== partition ||
      !decoded.sk?.S?.startsWith(COMMENT_SORT_PREFIX)
    ) {
      return validationFailure("cursor is not valid");
    }
    exclusiveStartKey = decoded;
  }

  // Comment ids are UUID version 7, so descending sort key order is newest first.
  const output = await dynamodb.send(
    new QueryCommand({
      TableName: requireEnv("COMMUNITY_TABLE_NAME"),
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
      ExpressionAttributeValues: {
        ":pk": { S: partition },
        ":prefix": { S: COMMENT_SORT_PREFIX },
      },
      ScanIndexForward: false,
      // The list must show the comment that the person posted a moment ago.
      ConsistentRead: true,
      Limit: pageSize.value,
      ...(exclusiveStartKey && { ExclusiveStartKey: exclusiveStartKey }),
    }),
  );

  const items = (output.Items ?? []).map((item) => toCommentView(unmarshall(item)));
  logInfo("comments listed", { recipeId, count: items.length });
  return success({
    items,
    ...(output.LastEvaluatedKey && { nextCursor: encodeCursor(output.LastEvaluatedKey) }),
  });
};
