import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { callerFromEvent } from "../shared/caller";
import {
  badRequest,
  failureResponse,
  internalError,
  jsonResponse,
  logError,
  parseJsonBody,
  unauthorized,
} from "../shared/http";
import { createComment } from "./core";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const recipeId = event.pathParameters?.recipeId;
  try {
    const caller = callerFromEvent(event);
    if (!caller) return unauthorized();

    const parsed = parseJsonBody(event.body);
    if (parsed === undefined) return badRequest("Request body must be valid JSON");

    const result = await createComment(recipeId, parsed, caller);
    if (!result.ok) return failureResponse(result);
    return jsonResponse(201, result.value);
  } catch (error) {
    logError("failed to create comment", error, { recipeId });
    return internalError();
  }
};
