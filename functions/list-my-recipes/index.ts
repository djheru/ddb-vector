import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { callerFromEvent } from "../shared/caller";
import {
  failureResponse,
  internalError,
  jsonResponse,
  logError,
  unauthorized,
} from "../shared/http";
import { listMyRecipes } from "./core";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const caller = callerFromEvent(event);
    if (!caller) return unauthorized();

    const result = await listMyRecipes(
      {
        pageSize: event.queryStringParameters?.pageSize,
        cursor: event.queryStringParameters?.cursor,
      },
      caller,
    );
    if (!result.ok) return failureResponse(result);
    return jsonResponse(200, result.value);
  } catch (error) {
    logError("failed to list own recipes", error);
    return internalError();
  }
};
