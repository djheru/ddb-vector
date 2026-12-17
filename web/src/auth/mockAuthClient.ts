import { isStrongPassword } from "./passwordPolicy";
import { createAuthError } from "./types";
import type { AuthClient, AuthUser } from "./types";

/**
 * In-memory stand-in for Cognito, for local design work and tests. It keeps
 * accounts and the session in the given storage so a page reload stays signed
 * in. A production build never uses it (see parseConfig).
 */
export const MOCK_CONFIRMATION_CODE = "123456";
export const MOCK_ACCOUNTS_KEY = "previa.mock.accounts";
export const MOCK_SESSION_KEY = "previa.mock.session";

export interface MockAccount extends AuthUser {
  readonly password: string;
  readonly confirmed: boolean;
}

type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const readJson = <T>(storage: KeyValueStore, key: string, fallback: T): T => {
  const raw = storage.getItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const normalize = (email: string): string => email.trim().toLowerCase();

export const createMockAuthClient = (storage: KeyValueStore = window.localStorage): AuthClient => {
  const accounts = (): MockAccount[] => readJson<MockAccount[]>(storage, MOCK_ACCOUNTS_KEY, []);
  const saveAccounts = (next: MockAccount[]): void =>
    storage.setItem(MOCK_ACCOUNTS_KEY, JSON.stringify(next));
  const find = (email: string): MockAccount | undefined =>
    accounts().find((account) => account.email === normalize(email));
  const replace = (updated: MockAccount): void =>
    saveAccounts(accounts().map((account) => (account.email === updated.email ? updated : account)));
  const session = (): AuthUser | null => readJson<AuthUser | null>(storage, MOCK_SESSION_KEY, null);

  const requireCode = (code: string): void => {
    if (code.trim() !== MOCK_CONFIRMATION_CODE) throw createAuthError("wrong_code");
  };

  return {
    currentUser: async () => session(),

    idToken: async () => {
      const user = session();
      return user ? `mock-id-token.${user.userId}` : null;
    },

    signIn: async (email, password) => {
      const account = find(email);
      if (!account || account.password !== password) throw createAuthError("invalid_credentials");
      if (!account.confirmed) return "confirmationRequired";
      const { userId, name } = account;
      storage.setItem(MOCK_SESSION_KEY, JSON.stringify({ userId, name, email: account.email }));
      return "signedIn";
    },

    signUp: async ({ name, email, password }) => {
      if (find(email)) throw createAuthError("account_exists");
      if (!isStrongPassword(password)) throw createAuthError("weak_password");
      saveAccounts([
        ...accounts(),
        {
          userId: `mock-${crypto.randomUUID()}`,
          name: name.trim(),
          email: normalize(email),
          password,
          confirmed: false,
        },
      ]);
    },

    confirmSignUp: async (email, code) => {
      requireCode(code);
      const account = find(email);
      if (!account) throw createAuthError("wrong_code");
      replace({ ...account, confirmed: true });
    },

    resendSignUpCode: async () => undefined,

    requestPasswordReset: async () => undefined,

    confirmPasswordReset: async (email, code, newPassword) => {
      requireCode(code);
      if (!isStrongPassword(newPassword)) throw createAuthError("weak_password");
      const account = find(email);
      if (!account) throw createAuthError("wrong_code");
      replace({ ...account, password: newPassword });
    },

    signOut: async () => {
      storage.removeItem(MOCK_SESSION_KEY);
    },
  };
};
