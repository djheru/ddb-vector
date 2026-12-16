import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { failureResponse, internalError, jsonResponse, logError } from "../shared/http";
import { listCuisines } from "./core";

/** The request has no parameter, so the event is not read. */
export const handler = async (_event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const result = await listCuisines();
    if (!result.ok) return failureResponse(result);
    return jsonResponse(200, result.value);
  } catch (error) {
    logError("failed to list cuisines", error);
    return internalError();
  }
};
