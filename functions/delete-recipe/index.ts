import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { callerFromEvent } from "../shared/caller";
import {
  failureResponse,
  internalError,
  jsonResponse,
  logError,
  unauthorized,
} from "../shared/http";
import { deleteRecipe } from "./core";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const recipeId = event.pathParameters?.recipeId;
  try {
    const caller = callerFromEvent(event);
    if (!caller) return unauthorized();

    const result = await deleteRecipe(recipeId, caller);
    if (!result.ok) return failureResponse(result);
    return jsonResponse(200, result.value);
  } catch (error) {
    logError("failed to delete recipe", error, { recipeId });
    return internalError();
  }
};
