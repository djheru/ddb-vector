export interface AuthUser {
  /** The Cognito `sub`. The API stores it as `ownerId` and `authorId`. */
  readonly userId: string;
  readonly name: string;
  readonly email: string;
}

export type SignInOutcome = "signedIn" | "confirmationRequired";

export interface SignUpInput {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

/**
 * Everything the app needs from an identity provider. The Cognito client and
 * the in-memory mock both implement it, so pages and tests never import
 * aws-amplify.
 */
export interface AuthClient {
  currentUser(): Promise<AuthUser | null>;
  /** The ID token for the API `Authorization` header, or null when signed out. */
  idToken(): Promise<string | null>;
  signIn(email: string, password: string): Promise<SignInOutcome>;
  /** A new account always needs the emailed code before the first sign-in. */
  signUp(input: SignUpInput): Promise<void>;
  confirmSignUp(email: string, code: string): Promise<void>;
  resendSignUpCode(email: string): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  confirmPasswordReset(email: string, code: string, newPassword: string): Promise<void>;
  signOut(): Promise<void>;
}

export type AuthErrorKind =
  | "invalid_credentials"
  | "account_exists"
  | "wrong_code"
  | "expired_code"
  | "weak_password"
  | "too_many_attempts"
  | "unknown";

export interface AuthError extends Error {
  readonly name: "AuthError";
  readonly kind: AuthErrorKind;
}

const AUTH_ERROR_MESSAGES: Record<AuthErrorKind, string> = {
  invalid_credentials: "That email and password do not match an account.",
  account_exists: "An account with this email already exists. Sign in instead.",
  wrong_code: "That code is not correct. Check the newest email and try again.",
  expired_code: "That code expired. Request a new one.",
  weak_password: "That password does not meet the rules below.",
  too_many_attempts: "Too many attempts. Wait a few minutes, then try again.",
  unknown: "Something went wrong on our side. Try again in a moment.",
};

export const createAuthError = (kind: AuthErrorKind): AuthError =>
  Object.assign(new Error(AUTH_ERROR_MESSAGES[kind]), { name: "AuthError" as const, kind });

export const isAuthError = (error: unknown): error is AuthError =>
  error instanceof Error && error.name === "AuthError" && "kind" in error;

export const describeAuthError = (error: unknown): string =>
  isAuthError(error) ? error.message : AUTH_ERROR_MESSAGES.unknown;
