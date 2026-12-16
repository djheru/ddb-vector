export type ApiErrorKind =
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "throttled"
  | "server"
  | "network";

export interface ApiError extends Error {
  readonly name: "ApiError";
  readonly kind: ApiErrorKind;
  /** HTTP status. 0 when the request did not reach the server. */
  readonly status: number;
}

const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_NOT_FOUND = 404;
const STATUS_TOO_MANY_REQUESTS = 429;
const STATUS_SERVER_ERROR_MIN = 500;

export const createApiError = (kind: ApiErrorKind, status: number, message: string): ApiError =>
  Object.assign(new Error(message), { name: "ApiError" as const, kind, status });

export const isApiError = (error: unknown): error is ApiError =>
  error instanceof Error && error.name === "ApiError" && "kind" in error && "status" in error;

export const kindForStatus = (status: number): ApiErrorKind => {
  if (status === STATUS_UNAUTHORIZED) return "unauthorized";
  if (status === STATUS_FORBIDDEN) return "forbidden";
  if (status === STATUS_NOT_FOUND) return "not_found";
  if (status === STATUS_TOO_MANY_REQUESTS) return "throttled";
  if (status >= STATUS_SERVER_ERROR_MIN) return "server";
  if (status >= STATUS_BAD_REQUEST) return "validation";
  return "server";
};

const FALLBACK_MESSAGES: Record<ApiErrorKind, string> = {
  validation: "The request was not accepted. Check the values and try again.",
  unauthorized: "Your session ended. Sign in again to continue.",
  forbidden: "Only the owner can change this.",
  not_found: "This item no longer exists.",
  throttled: "Too many requests at once. Wait a few seconds, then try again.",
  server: "The kitchen had a problem on its side. Try again in a moment.",
  network: "No connection to the server. Check your network, then try again.",
};

export const fallbackMessage = (kind: ApiErrorKind): string => FALLBACK_MESSAGES[kind];

/**
 * Text for the person at the screen. A 400 carries the server's own
 * explanation, which names the field. Other kinds use fixed wording so that
 * no internal detail reaches the page.
 */
export const describeError = (error: unknown): string => {
  if (!isApiError(error)) return FALLBACK_MESSAGES.server;
  if (error.kind === "validation" && error.message) return error.message;
  return FALLBACK_MESSAGES[error.kind];
};
