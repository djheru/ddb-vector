import { Amplify } from "aws-amplify";
import {
  confirmResetPassword,
  confirmSignUp,
  fetchAuthSession,
  resendSignUpCode,
  resetPassword,
  signIn,
  signOut,
  signUp,
} from "aws-amplify/auth";
import type { AppConfig } from "../config";
import { createAuthError } from "./types";
import type { AuthClient, AuthErrorKind, AuthUser } from "./types";

/**
 * The browser form of an Amplify call. Some calls have a second overload that
 * takes a server context first; `Parameters` reads the last overload, which is
 * the browser one.
 */
type BrowserCall<Call extends (...args: never[]) => unknown> = (
  ...args: Parameters<Call>
) => ReturnType<Call>;

/** The aws-amplify calls this client uses. Tests replace them with fakes. */
export interface AmplifyAuthApi {
  configure: (userPoolId: string, userPoolClientId: string) => void;
  fetchAuthSession: BrowserCall<typeof fetchAuthSession>;
  signIn: BrowserCall<typeof signIn>;
  signUp: BrowserCall<typeof signUp>;
  confirmSignUp: BrowserCall<typeof confirmSignUp>;
  resendSignUpCode: BrowserCall<typeof resendSignUpCode>;
  resetPassword: BrowserCall<typeof resetPassword>;
  confirmResetPassword: BrowserCall<typeof confirmResetPassword>;
  signOut: BrowserCall<typeof signOut>;
}

const defaultApi: AmplifyAuthApi = {
  configure: (userPoolId, userPoolClientId) => {
    Amplify.configure({
      Auth: { Cognito: { userPoolId, userPoolClientId, loginWith: { email: true } } },
    });
  },
  fetchAuthSession,
  signIn,
  signUp,
  confirmSignUp,
  resendSignUpCode,
  resetPassword,
  confirmResetPassword,
  signOut,
};

const ERROR_KINDS: Record<string, AuthErrorKind> = {
  NotAuthorizedException: "invalid_credentials",
  UserNotFoundException: "invalid_credentials",
  UsernameExistsException: "account_exists",
  CodeMismatchException: "wrong_code",
  ExpiredCodeException: "expired_code",
  InvalidPasswordException: "weak_password",
  LimitExceededException: "too_many_attempts",
  TooManyRequestsException: "too_many_attempts",
  TooManyFailedAttemptsException: "too_many_attempts",
};

const ALREADY_SIGNED_IN = "UserAlreadyAuthenticatedException";

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "");

/** Converts a Cognito error into the app's own error type and throws it. */
const rethrow = (error: unknown): never => {
  throw createAuthError(ERROR_KINDS[errorName(error)] ?? "unknown");
};

const emailLocalPart = (email: string): string => email.split("@")[0] ?? email;

export const createAmplifyAuthClient = (
  config: Pick<AppConfig, "userPoolId" | "userPoolClientId">,
  api: AmplifyAuthApi = defaultApi,
): AuthClient => {
  api.configure(config.userPoolId, config.userPoolClientId);

  // fetchAuthSession refreshes an expired ID token with the refresh token.
  const idTokenOrNull = async () => {
    try {
      const session = await api.fetchAuthSession();
      return session.tokens?.idToken ?? null;
    } catch {
      return null;
    }
  };

  const attemptSignIn = async (email: string, password: string) => {
    const result = await api.signIn({ username: email, password });
    if (result.isSignedIn) return "signedIn" as const;
    if (result.nextStep.signInStep === "CONFIRM_SIGN_UP") return "confirmationRequired" as const;
    // The pool has no MFA and no forced password change, so no other step is expected.
    throw createAuthError("unknown");
  };

  return {
    currentUser: async (): Promise<AuthUser | null> => {
      const token = await idTokenOrNull();
      if (!token) return null;
      const { sub, email, name } = token.payload;
      if (typeof sub !== "string") return null;
      const safeEmail = typeof email === "string" ? email : "";
      return {
        userId: sub,
        email: safeEmail,
        name: typeof name === "string" && name.trim() !== "" ? name : emailLocalPart(safeEmail),
      };
    },

    idToken: async () => (await idTokenOrNull())?.toString() ?? null,

    signIn: async (email, password) => {
      try {
        return await attemptSignIn(email, password);
      } catch (error) {
        if (errorName(error) === "UserNotConfirmedException") return "confirmationRequired";
        if (errorName(error) !== ALREADY_SIGNED_IN) return rethrow(error);
      }
      // A stale session from another tab blocks signIn. Clear it and try once more.
      try {
        await api.signOut();
        return await attemptSignIn(email, password);
      } catch (error) {
        return rethrow(error);
      }
    },

    signUp: async ({ name, email, password }) => {
      try {
        await api.signUp({
          username: email,
          password,
          options: { userAttributes: { email, name } },
        });
      } catch (error) {
        rethrow(error);
      }
    },

    confirmSignUp: async (email, code) => {
      try {
        await api.confirmSignUp({ username: email, confirmationCode: code });
      } catch (error) {
        rethrow(error);
      }
    },

    resendSignUpCode: async (email) => {
      try {
        await api.resendSignUpCode({ username: email });
      } catch (error) {
        rethrow(error);
      }
    },

    requestPasswordReset: async (email) => {
      try {
        await api.resetPassword({ username: email });
      } catch (error) {
        // Cognito does not say whether the address has an account. Neither do we.
        if (errorName(error) === "UserNotFoundException") return;
        rethrow(error);
      }
    },

    confirmPasswordReset: async (email, code, newPassword) => {
      try {
        await api.confirmResetPassword({ username: email, confirmationCode: code, newPassword });
      } catch (error) {
        rethrow(error);
      }
    },

    signOut: async () => {
      try {
        await api.signOut();
      } catch (error) {
        rethrow(error);
      }
    },
  };
};
