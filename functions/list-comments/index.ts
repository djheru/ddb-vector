import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { failureResponse, internalError, jsonResponse, logError } from "../shared/http";
import { listComments } from "./core";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const recipeId = event.pathParameters?.recipeId;
  try {
    const result = await listComments(recipeId, {
      pageSize: event.queryStringParameters?.pageSize,
      cursor: event.queryStringParameters?.cursor,
    });
    if (!result.ok) return failureResponse(result);
    return jsonResponse(200, result.value);
  } catch (error) {
    logError("failed to list comments", error, { recipeId });
    return internalError();
  }
};
