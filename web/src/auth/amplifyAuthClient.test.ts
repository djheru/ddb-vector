import { describe, expect, it, vi } from "vitest";
import { createAmplifyAuthClient } from "./amplifyAuthClient";
import type { AmplifyAuthApi } from "./amplifyAuthClient";
import { isAuthError } from "./types";
import type { AuthErrorKind } from "./types";

const CONFIG = { userPoolId: "us-east-1_ABC", userPoolClientId: "client123" };
const EMAIL = "ada@example.com";
const PASSWORD = "Simmer!2026";

type SessionResult = Awaited<ReturnType<AmplifyAuthApi["fetchAuthSession"]>>;
type SignInResult = Awaited<ReturnType<AmplifyAuthApi["signIn"]>>;

const cognitoError = (name: string): Error => Object.assign(new Error(name), { name });

const sessionWith = (payload: Record<string, unknown>, raw = "raw.id.token"): SessionResult =>
  ({ tokens: { idToken: { payload, toString: () => raw } } }) as unknown as SessionResult;

const signInResult = (isSignedIn: boolean, signInStep = "DONE"): SignInResult =>
  ({ isSignedIn, nextStep: { signInStep } }) as unknown as SignInResult;

const createApi = (overrides: Partial<AmplifyAuthApi> = {}) => {
  const api = {
    configure: vi.fn<AmplifyAuthApi["configure"]>(),
    fetchAuthSession: vi.fn<AmplifyAuthApi["fetchAuthSession"]>(async () => ({}) as SessionResult),
    signIn: vi.fn<AmplifyAuthApi["signIn"]>(async () => signInResult(true)),
    signUp: vi.fn<AmplifyAuthApi["signUp"]>(),
    confirmSignUp: vi.fn<AmplifyAuthApi["confirmSignUp"]>(),
    resendSignUpCode: vi.fn<AmplifyAuthApi["resendSignUpCode"]>(),
    resetPassword: vi.fn<AmplifyAuthApi["resetPassword"]>(),
    confirmResetPassword: vi.fn<AmplifyAuthApi["confirmResetPassword"]>(),
    signOut: vi.fn<AmplifyAuthApi["signOut"]>(async () => undefined),
    ...overrides,
  };
  return { api, client: createAmplifyAuthClient(CONFIG, api) };
};

const kindOf = async (work: Promise<unknown>): Promise<AuthErrorKind | "no error"> => {
  const failure = await work.then(
    () => null,
    (error: unknown) => error,
  );
  return isAuthError(failure) ? failure.kind : "no error";
};

describe("setup", () => {
  it("configures Amplify with the pool and the client id", () => {
    const { api } = createApi();
    expect(api.configure).toHaveBeenCalledExactlyOnceWith("us-east-1_ABC", "client123");
  });
});

describe("currentUser", () => {
  it("reads the id, name, and email from the ID token", async () => {
    const { client } = createApi({
      fetchAuthSession: vi.fn(async () => sessionWith({ sub: "sub-1", email: EMAIL, name: "Ada Okafor" })),
    });
    await expect(client.currentUser()).resolves.toEqual({
      userId: "sub-1",
      email: EMAIL,
      name: "Ada Okafor",
    });
  });

  it("falls back to the first part of the email when the name is missing", async () => {
    const { client } = createApi({
      fetchAuthSession: vi.fn(async () => sessionWith({ sub: "sub-1", email: EMAIL })),
    });
    await expect(client.currentUser()).resolves.toMatchObject({ name: "ada" });
  });

  it("is null with no session", async () => {
    const { client } = createApi();
    await expect(client.currentUser()).resolves.toBeNull();
  });

  it("is null when the session cannot be read", async () => {
    const { client } = createApi({
      fetchAuthSession: vi.fn(async () => {
        throw cognitoError("NetworkError");
      }),
    });
    await expect(client.currentUser()).resolves.toBeNull();
  });
});

describe("idToken", () => {
  it("returns the raw ID token for the Authorization header", async () => {
    const { client } = createApi({
      fetchAuthSession: vi.fn(async () => sessionWith({ sub: "sub-1" }, "aaa.bbb.ccc")),
    });
    await expect(client.idToken()).resolves.toBe("aaa.bbb.ccc");
  });

  it("is null when signed out", async () => {
    const { client } = createApi();
    await expect(client.idToken()).resolves.toBeNull();
  });
});

describe("signIn", () => {
  it("signs in with the email as the username", async () => {
    const { api, client } = createApi();
    await expect(client.signIn(EMAIL, PASSWORD)).resolves.toBe("signedIn");
    expect(api.signIn).toHaveBeenCalledWith({ username: EMAIL, password: PASSWORD });
  });

  it("reports an account that still needs its code, from the next step", async () => {
    const { client } = createApi({ signIn: vi.fn(async () => signInResult(false, "CONFIRM_SIGN_UP")) });
    await expect(client.signIn(EMAIL, PASSWORD)).resolves.toBe("confirmationRequired");
  });

  it("reports an account that still needs its code, from the error", async () => {
    const { client } = createApi({
      signIn: vi.fn(async () => {
        throw cognitoError("UserNotConfirmedException");
      }),
    });
    await expect(client.signIn(EMAIL, PASSWORD)).resolves.toBe("confirmationRequired");
  });

  it("clears a stale session and tries once more", async () => {
    const signIn = vi
      .fn<AmplifyAuthApi["signIn"]>()
      .mockRejectedValueOnce(cognitoError("UserAlreadyAuthenticatedException"))
      .mockResolvedValueOnce(signInResult(true));
    const { api, client } = createApi({ signIn });

    await expect(client.signIn(EMAIL, PASSWORD)).resolves.toBe("signedIn");
    expect(api.signOut).toHaveBeenCalledOnce();
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["NotAuthorizedException", "invalid_credentials"],
    ["UserNotFoundException", "invalid_credentials"],
    ["LimitExceededException", "too_many_attempts"],
    ["SomethingNew", "unknown"],
  ] as const)("maps %s to %s", async (name, kind) => {
    const { client } = createApi({
      signIn: vi.fn(async () => {
        throw cognitoError(name);
      }),
    });
    expect(await kindOf(client.signIn(EMAIL, PASSWORD))).toBe(kind);
  });

  it("does not accept a sign-in step that the pool should never ask for", async () => {
    const { client } = createApi({
      signIn: vi.fn(async () => signInResult(false, "CONFIRM_SIGN_IN_WITH_SMS_CODE")),
    });
    expect(await kindOf(client.signIn(EMAIL, PASSWORD))).toBe("unknown");
  });
});

describe("sign-up and codes", () => {
  it("sends the name and email as user attributes", async () => {
    const { api, client } = createApi();
    await client.signUp({ name: "Ada Okafor", email: EMAIL, password: PASSWORD });
    expect(api.signUp).toHaveBeenCalledWith({
      username: EMAIL,
      password: PASSWORD,
      options: { userAttributes: { email: EMAIL, name: "Ada Okafor" } },
    });
  });

  it.each([
    ["UsernameExistsException", "account_exists"],
    ["InvalidPasswordException", "weak_password"],
  ] as const)("maps %s to %s on sign-up", async (name, kind) => {
    const { client } = createApi({
      signUp: vi.fn(async () => {
        throw cognitoError(name);
      }),
    });
    expect(await kindOf(client.signUp({ name: "Ada", email: EMAIL, password: PASSWORD }))).toBe(kind);
  });

  it("confirms with the emailed code", async () => {
    const { api, client } = createApi();
    await client.confirmSignUp(EMAIL, "123456");
    expect(api.confirmSignUp).toHaveBeenCalledWith({ username: EMAIL, confirmationCode: "123456" });
  });

  it.each([
    ["CodeMismatchException", "wrong_code"],
    ["ExpiredCodeException", "expired_code"],
  ] as const)("maps %s to %s on confirmation", async (name, kind) => {
    const { client } = createApi({
      confirmSignUp: vi.fn(async () => {
        throw cognitoError(name);
      }),
    });
    expect(await kindOf(client.confirmSignUp(EMAIL, "000000"))).toBe(kind);
  });

  it("asks for a new code", async () => {
    const { api, client } = createApi();
    await client.resendSignUpCode(EMAIL);
    expect(api.resendSignUpCode).toHaveBeenCalledWith({ username: EMAIL });
  });
});

describe("password reset", () => {
  it("starts a reset", async () => {
    const { api, client } = createApi();
    await client.requestPasswordReset(EMAIL);
    expect(api.resetPassword).toHaveBeenCalledWith({ username: EMAIL });
  });

  it("does not reveal that an address has no account", async () => {
    const { client } = createApi({
      resetPassword: vi.fn(async () => {
        throw cognitoError("UserNotFoundException");
      }),
    });
    await expect(client.requestPasswordReset("nobody@example.com")).resolves.toBeUndefined();
  });

  it("still reports throttling on a reset request", async () => {
    const { client } = createApi({
      resetPassword: vi.fn(async () => {
        throw cognitoError("LimitExceededException");
      }),
    });
    expect(await kindOf(client.requestPasswordReset(EMAIL))).toBe("too_many_attempts");
  });

  it("finishes a reset with the code and the new password", async () => {
    const { api, client } = createApi();
    await client.confirmPasswordReset(EMAIL, "654321", PASSWORD);
    expect(api.confirmResetPassword).toHaveBeenCalledWith({
      username: EMAIL,
      confirmationCode: "654321",
      newPassword: PASSWORD,
    });
  });
});

describe("signOut", () => {
  it("signs out of Cognito", async () => {
    const { api, client } = createApi();
    await client.signOut();
    expect(api.signOut).toHaveBeenCalledOnce();
  });
});
