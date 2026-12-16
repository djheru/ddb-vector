import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { callerFromEvent } from "../shared/caller";
import {
  failureResponse,
  internalError,
  jsonResponse,
  logError,
  unauthorized,
} from "../shared/http";
import { deleteComment } from "./core";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const recipeId = event.pathParameters?.recipeId;
  const commentId = event.pathParameters?.commentId;
  try {
    const caller = callerFromEvent(event);
    if (!caller) return unauthorized();

    const result = await deleteComment(recipeId, commentId, caller);
    if (!result.ok) return failureResponse(result);
    return jsonResponse(200, result.value);
  } catch (error) {
    logError("failed to delete comment", error, { recipeId, commentId });
    return internalError();
  }
};
