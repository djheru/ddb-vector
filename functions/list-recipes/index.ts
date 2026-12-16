import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { failureResponse, internalError, jsonResponse, logError } from "../shared/http";
import { listRecipes } from "./core";
import { parseListQuery } from "./query";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const params = parseListQuery(event.queryStringParameters ?? {});
    if (!params.ok) return failureResponse(params);
    const result = await listRecipes(params.value);
    if (!result.ok) return failureResponse(result);
    return jsonResponse(200, result.value);
  } catch (error) {
    logError("failed to list recipes", error);
    return internalError();
  }
};
