import { DeleteItemCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { UserCaller } from "../shared/caller";
import { commentSortKey, recipePartition } from "../shared/community";
import { logInfo, requireEnv } from "../shared/http";
import {
  forbiddenFailure,
  notFoundFailure,
  success,
  validationFailure,
} from "../shared/results";
import type { CoreResult } from "../shared/results";
import { conditionFailureItem, isConditionalCheckFailed, UUID_PATTERN } from "../shared/types";

const dynamodb = new DynamoDBClient({});

export interface DeleteCommentOutput {
  message: string;
}

export const deleteComment = async (
  recipeId: unknown,
  commentId: unknown,
  caller: UserCaller,
): Promise<CoreResult<DeleteCommentOutput>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }
  if (typeof commentId !== "string" || !UUID_PATTERN.test(commentId)) {
    return validationFailure("commentId must be a UUID");
  }

  try {
    // One conditional write: the condition is the existence check and the
    // author check. A failed condition returns the item if one exists.
    await dynamodb.send(
      new DeleteItemCommand({
        TableName: requireEnv("COMMUNITY_TABLE_NAME"),
        Key: { pk: { S: recipePartition(recipeId) }, sk: { S: commentSortKey(commentId) } },
        ConditionExpression: "attribute_exists(pk) AND authorId = :callerId",
        ExpressionAttributeValues: { ":callerId": { S: caller.userId } },
        ReturnValuesOnConditionCheckFailure: "ALL_OLD",
      }),
    );
  } catch (error) {
    if (isConditionalCheckFailed(error)) {
      if (conditionFailureItem(error)) {
        logInfo("comment delete refused: caller is not the author", { recipeId, commentId });
        return forbiddenFailure("Only the author can delete this comment");
      }
      return notFoundFailure("Comment not found");
    }
    throw error;
  }

  logInfo("comment deleted", { recipeId, commentId });
  return success({ message: "Comment deleted" });
};
