import type { APIGatewayProxyEvent } from "aws-lambda";

/** A signed-in user. The id is the Cognito `sub` claim. */
export interface UserCaller {
  readonly kind: "user";
  readonly userId: string;
  readonly displayName: string;
}

/**
 * The curator path: the AppSync API, which an API key protects. An admin
 * caller creates recipes with no owner and can change or delete any recipe.
 */
export interface AdminCaller {
  readonly kind: "admin";
}

export type Caller = UserCaller | AdminCaller;

export const ADMIN_CALLER: AdminCaller = { kind: "admin" };

const DISPLAY_NAME_MAX_LENGTH = 100;
const FALLBACK_DISPLAY_NAME = "Home cook";
const UPLOADS_PREFIX = "uploads";

const nonBlank = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/**
 * Reads the caller from the claims that the Cognito authorizer adds to the
 * request. Returns undefined when the request did not pass an authorizer.
 */
export const callerFromEvent = (event: APIGatewayProxyEvent): UserCaller | undefined => {
  const claims = event.requestContext?.authorizer?.claims as Record<string, unknown> | undefined;
  const userId = nonBlank(claims?.sub);
  if (!userId) return undefined;
  // The display name is public. The email address is not a fallback for it:
  // a part of the address would then show on recipes and comments.
  const displayName = nonBlank(claims?.name) ?? FALLBACK_DISPLAY_NAME;
  return { kind: "user", userId, displayName: displayName.slice(0, DISPLAY_NAME_MAX_LENGTH) };
};

/** Each user uploads below a folder named after the user id. */
export const uploadPrefixFor = (userId: string): string => `${UPLOADS_PREFIX}/${userId}/`;

/** A user can attach only an image that the same user uploaded. */
export const ownsImageKey = (caller: Caller, imageKey: string): boolean =>
  caller.kind === "admin" || imageKey.startsWith(uploadPrefixFor(caller.userId));
