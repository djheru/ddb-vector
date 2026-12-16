import { beforeEach, describe, expect, it } from "vitest";
import { createMockAuthClient, MOCK_CONFIRMATION_CODE, MOCK_SESSION_KEY } from "./mockAuthClient";
import type { AuthClient } from "./types";

const EMAIL = "ada@example.com";
const PASSWORD = "Simmer!2026";

const createStorage = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
};

let client: AuthClient;

const createConfirmedAccount = async (): Promise<void> => {
  await client.signUp({ name: "Ada Okafor", email: EMAIL, password: PASSWORD });
  await client.confirmSignUp(EMAIL, MOCK_CONFIRMATION_CODE);
};

beforeEach(() => {
  client = createMockAuthClient(createStorage());
});

describe("the mock auth client", () => {
  it("starts signed out", async () => {
    await expect(client.currentUser()).resolves.toBeNull();
    await expect(client.idToken()).resolves.toBeNull();
  });

  it("needs the confirmation code before the first sign-in", async () => {
    await client.signUp({ name: "Ada Okafor", email: EMAIL, password: PASSWORD });
    await expect(client.signIn(EMAIL, PASSWORD)).resolves.toBe("confirmationRequired");
    await expect(client.currentUser()).resolves.toBeNull();
  });

  it("signs in after confirmation and issues a token that names the user", async () => {
    await createConfirmedAccount();

    await expect(client.signIn(` ${EMAIL.toUpperCase()} `, PASSWORD)).resolves.toBe("signedIn");

    const user = await client.currentUser();
    expect(user).toMatchObject({ name: "Ada Okafor", email: EMAIL });
    await expect(client.idToken()).resolves.toBe(`mock-id-token.${user?.userId}`);
  });

  it("rejects a wrong password and an unknown account in the same way", async () => {
    await createConfirmedAccount();
    await expect(client.signIn(EMAIL, "wrong")).rejects.toMatchObject({ kind: "invalid_credentials" });
    await expect(client.signIn("nobody@example.com", PASSWORD)).rejects.toMatchObject({
      kind: "invalid_credentials",
    });
  });

  it("rejects a second account with the same email", async () => {
    await createConfirmedAccount();
    await expect(
      client.signUp({ name: "Other", email: EMAIL.toUpperCase(), password: PASSWORD }),
    ).rejects.toMatchObject({ kind: "account_exists" });
  });

  it("applies the password policy", async () => {
    await expect(client.signUp({ name: "Ada", email: EMAIL, password: "short" })).rejects.toMatchObject({
      kind: "weak_password",
    });
  });

  it("rejects a wrong confirmation code", async () => {
    await client.signUp({ name: "Ada", email: EMAIL, password: PASSWORD });
    await expect(client.confirmSignUp(EMAIL, "000000")).rejects.toMatchObject({ kind: "wrong_code" });
  });

  it("changes the password with the reset code", async () => {
    await createConfirmedAccount();
    await client.requestPasswordReset(EMAIL);
    await client.confirmPasswordReset(EMAIL, MOCK_CONFIRMATION_CODE, "Braise#2027x");

    await expect(client.signIn(EMAIL, PASSWORD)).rejects.toMatchObject({ kind: "invalid_credentials" });
    await expect(client.signIn(EMAIL, "Braise#2027x")).resolves.toBe("signedIn");
  });

  it("signs out", async () => {
    await createConfirmedAccount();
    await client.signIn(EMAIL, PASSWORD);
    await client.signOut();
    await expect(client.currentUser()).resolves.toBeNull();
  });

  it("keeps the session in storage, so a reload stays signed in", async () => {
    const storage = createStorage();
    const first = createMockAuthClient(storage);
    await first.signUp({ name: "Ada Okafor", email: EMAIL, password: PASSWORD });
    await first.confirmSignUp(EMAIL, MOCK_CONFIRMATION_CODE);
    await first.signIn(EMAIL, PASSWORD);

    const afterReload = createMockAuthClient(storage);
    await expect(afterReload.currentUser()).resolves.toMatchObject({ email: EMAIL });
  });

  it("treats a damaged session entry as signed out", async () => {
    const storage = createStorage();
    storage.setItem(MOCK_SESSION_KEY, "{not json");
    await expect(createMockAuthClient(storage).currentUser()).resolves.toBeNull();
  });
});
