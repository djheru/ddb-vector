import { DynamoDBClient, TransactWriteItemsCommand } from "@aws-sdk/client-dynamodb";
import type { UserCaller } from "../shared/caller";
import { commentSortKey, recipePartition } from "../shared/community";
import { logInfo, requireEnv } from "../shared/http";
import { uuidv7 } from "../shared/ids";
import { notFoundFailure, success, validationFailure } from "../shared/results";
import type { CoreResult } from "../shared/results";
import { retryOnTransactionConflict } from "../shared/transactions";
import {
  cancellationCodes,
  COMMENT_BODY_MAX_LENGTH,
  COMMENT_BODY_MIN_LENGTH,
  CONDITION_FAILED_CODE,
  isRecord,
  UUID_PATTERN,
} from "../shared/types";
import type { CommentView } from "../list-comments/core";

const dynamodb = new DynamoDBClient({});

export const createComment = async (
  recipeId: unknown,
  input: unknown,
  caller: UserCaller,
): Promise<CoreResult<CommentView>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }
  const rawBody = isRecord(input) ? input.body : undefined;
  const body = typeof rawBody === "string" ? rawBody.trim() : "";
  if (
    typeof rawBody !== "string" ||
    rawBody.length > COMMENT_BODY_MAX_LENGTH ||
    body.length < COMMENT_BODY_MIN_LENGTH
  ) {
    return validationFailure(
      `body must be a string of ${COMMENT_BODY_MIN_LENGTH}-${COMMENT_BODY_MAX_LENGTH} characters that is not only white space`,
    );
  }

  const comment: CommentView = {
    commentId: uuidv7(),
    recipeId,
    authorId: caller.userId,
    authorName: caller.displayName,
    body,
    createdAt: new Date().toISOString(),
  };

  try {
    // The condition check and the put are one transaction: a comment cannot
    // land on a recipe that does not exist, and no read is needed first.
    // A rating of the same recipe can hold the recipe item for a moment. The
    // retry sends the same comment id, so it cannot store the comment twice.
    await retryOnTransactionConflict(() =>
      dynamodb.send(
        new TransactWriteItemsCommand({
          TransactItems: [
            {
              ConditionCheck: {
                TableName: requireEnv("TABLE_NAME"),
                Key: { recipeId: { S: recipeId } },
                ConditionExpression: "attribute_exists(recipeId)",
              },
            },
            {
              Put: {
                TableName: requireEnv("COMMUNITY_TABLE_NAME"),
                Item: {
                  pk: { S: recipePartition(recipeId) },
                  sk: { S: commentSortKey(comment.commentId) },
                  commentId: { S: comment.commentId },
                  recipeId: { S: recipeId },
                  authorId: { S: comment.authorId },
                  authorName: { S: comment.authorName },
                  body: { S: comment.body },
                  createdAt: { S: comment.createdAt },
                },
              },
            },
          ],
        }),
      ),
    );
  } catch (error) {
    if (cancellationCodes(error)?.[0] === CONDITION_FAILED_CODE) {
      logInfo("recipe not found for comment", { recipeId });
      return notFoundFailure("Recipe not found");
    }
    throw error;
  }

  logInfo("comment created", { recipeId, commentId: comment.commentId });
  return success(comment);
};
