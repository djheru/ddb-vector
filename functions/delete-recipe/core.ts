import {
  BatchWriteItemCommand,
  DeleteItemCommand,
  DynamoDBClient,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import type { AttributeValue, WriteRequest } from "@aws-sdk/client-dynamodb";
import type { Caller } from "../shared/caller";
import { ownedRecipeSortKey, recipePartition, userPartition } from "../shared/community";
import { logError, logInfo, requireEnv } from "../shared/http";
import { deleteImage } from "../shared/images";
import {
  forbiddenFailure,
  notFoundFailure,
  success,
  validationFailure,
} from "../shared/results";
import type { CoreResult } from "../shared/results";
import { retryOnTransactionConflict } from "../shared/transactions";
import { conditionFailureItem, isConditionalCheckFailed, UUID_PATTERN } from "../shared/types";

const dynamodb = new DynamoDBClient({});

// BatchWriteItem takes at most 25 requests, so each query page is one batch.
const CLEANUP_BATCH_SIZE = 25;
// 40 pages of 25 covers 1000 comments and ratings in one invocation.
const CLEANUP_MAX_PAGES = 40;
const CLEANUP_WRITE_ATTEMPTS = 3;

export interface DeleteRecipeOutput {
  message: string;
}

const deleteOwnerPointer = async (ownerId: string, recipeId: string): Promise<void> => {
  await dynamodb.send(
    new DeleteItemCommand({
      TableName: requireEnv("COMMUNITY_TABLE_NAME"),
      Key: { pk: { S: userPartition(ownerId) }, sk: { S: ownedRecipeSortKey(recipeId) } },
    }),
  );
};

const deleteBatch = async (tableName: string, requests: WriteRequest[]): Promise<void> => {
  let pending = requests;
  for (let attempt = 0; attempt < CLEANUP_WRITE_ATTEMPTS && pending.length > 0; attempt += 1) {
    const output = await dynamodb.send(
      new BatchWriteItemCommand({ RequestItems: { [tableName]: pending } }),
    );
    pending = output.UnprocessedItems?.[tableName] ?? [];
  }
  if (pending.length > 0) {
    throw new Error(`BatchWriteItem left ${pending.length} community items undeleted`);
  }
};

/** Deletes the comments and ratings of a recipe: one Query partition, no scan. */
const deleteCommunityItems = async (recipeId: string): Promise<void> => {
  const tableName = requireEnv("COMMUNITY_TABLE_NAME");
  let startKey: Record<string, AttributeValue> | undefined;
  for (let page = 0; page < CLEANUP_MAX_PAGES; page += 1) {
    const output = await dynamodb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": { S: recipePartition(recipeId) } },
        ProjectionExpression: "pk, sk",
        // A comment from a moment before the delete must be in the result.
        ConsistentRead: true,
        Limit: CLEANUP_BATCH_SIZE,
        ...(startKey && { ExclusiveStartKey: startKey }),
      }),
    );
    const requests = (output.Items ?? []).flatMap((item): WriteRequest[] =>
      item.pk && item.sk ? [{ DeleteRequest: { Key: { pk: item.pk, sk: item.sk } } }] : [],
    );
    if (requests.length > 0) await deleteBatch(tableName, requests);
    startKey = output.LastEvaluatedKey;
    if (!startKey) return;
  }
  throw new Error(`Community items remain after ${CLEANUP_MAX_PAGES} cleanup pages`);
};

export const deleteRecipe = async (
  recipeId: unknown,
  caller: Caller,
): Promise<CoreResult<DeleteRecipeOutput>> => {
  if (typeof recipeId !== "string" || !UUID_PATTERN.test(recipeId)) {
    return validationFailure("recipeId must be a UUID");
  }

  const isUser = caller.kind === "user";
  let deleted: Record<string, AttributeValue> | undefined;
  try {
    // One conditional write: the condition is the existence check and the
    // owner check. ALL_OLD returns what the cleanup needs.
    // A rating of this recipe can hold the item for a moment.
    const output = await retryOnTransactionConflict(() =>
      dynamodb.send(
        new DeleteItemCommand({
          TableName: requireEnv("TABLE_NAME"),
          Key: { recipeId: { S: recipeId } },
          ConditionExpression: isUser
            ? "attribute_exists(recipeId) AND ownerId = :callerId"
            : "attribute_exists(recipeId)",
          ...(isUser && { ExpressionAttributeValues: { ":callerId": { S: caller.userId } } }),
          ReturnValues: "ALL_OLD",
          ReturnValuesOnConditionCheckFailure: "ALL_OLD",
        }),
      ),
    );
    deleted = output.Attributes;
  } catch (error) {
    if (isConditionalCheckFailed(error)) {
      if (conditionFailureItem(error)) {
        logInfo("delete refused: caller is not the owner", { recipeId });
        return forbiddenFailure("Only the owner can delete this recipe");
      }
      logInfo("recipe not found for delete", { recipeId });
      return notFoundFailure("Recipe not found");
    }
    throw error;
  }

  // The recipe is gone. Each cleanup step is independent and best effort: a
  // failure leaves unreachable data, not a wrong response, so it is logged.
  const ownerId = deleted?.ownerId?.S;
  const steps = await Promise.allSettled([
    ownerId ? deleteOwnerPointer(ownerId, recipeId) : Promise.resolve(),
    deleteImage(deleted?.imageKey?.S),
    deleteCommunityItems(recipeId),
  ]);
  for (const step of steps) {
    if (step.status === "rejected") {
      logError("recipe cleanup step failed", step.reason, { recipeId });
    }
  }

  logInfo("recipe deleted", { recipeId, callerKind: caller.kind });
  return success({ message: "Recipe deleted" });
};
