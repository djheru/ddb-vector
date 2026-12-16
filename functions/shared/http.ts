import type { APIGatewayProxyResult } from "aws-lambda";
import type { CoreFailure, CoreFailureKind } from "./results";

// The site and the API have different origins, so the browser needs this
// header on every response. The API uses a token header, not cookies, so
// any origin is safe.
const RESPONSE_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
};

export const jsonResponse = (statusCode: number, body: unknown): APIGatewayProxyResult => ({
  statusCode,
  headers: RESPONSE_HEADERS,
  body: JSON.stringify(body),
});

export const badRequest = (error: string): APIGatewayProxyResult => jsonResponse(400, { error });

export const notFound = (error: string): APIGatewayProxyResult => jsonResponse(404, { error });

const FAILURE_STATUS = {
  validation: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
} satisfies Record<CoreFailureKind, number>;

/** Maps a core failure to its REST status code. */
export const failureResponse = (failure: CoreFailure): APIGatewayProxyResult =>
  jsonResponse(FAILURE_STATUS[failure.kind], { error: failure.message });

/** For a protected route that received no authorizer claims. */
export const unauthorized = (): APIGatewayProxyResult =>
  jsonResponse(FAILURE_STATUS.unauthorized, { error: "Unauthorized" });

/**
 * Every 500 body is exactly this generic message. Details are logged
 * server-side via logError and never leave the process.
 */
export const internalError = (): APIGatewayProxyResult =>
  jsonResponse(500, { error: "Internal server error" });

export const logInfo = (msg: string, context: Record<string, unknown> = {}): void => {
  console.log(JSON.stringify({ level: "info", msg, ...context }));
};

const serializeError = (error: unknown): Record<string, unknown> =>
  error instanceof Error
    ? { name: error.name, message: error.message, stack: error.stack }
    : { value: String(error) };

export const logError = (
  msg: string,
  error: unknown,
  context: Record<string, unknown> = {},
): void => {
  console.error(JSON.stringify({ level: "error", msg, error: serializeError(error), ...context }));
};

/** Returns undefined for a missing, empty, or malformed body instead of throwing. */
export const parseJsonBody = (body: string | null): unknown => {
  if (body === null || body === "") return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
};

export const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
};
