import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestUser,
  deleteOwnedRecipes,
  deleteTestUser,
  generatePassword,
  runWithTestUsers,
} from "../../scripts/test-users";
import type { TestUser, TestUserDependencies } from "../../scripts/test-users";

const cognitoMock = mockClient(CognitoIdentityProviderClient);
const client = new CognitoIdentityProviderClient({ region: "us-east-1" });

const POOL = { userPoolId: "us-east-1_TESTPOOL", clientId: "testclientid" };
const ID_TOKEN = "header.payload.signature";
const API_URL = "https://api.example.test/prod";

beforeEach(() => {
  cognitoMock.reset();
  cognitoMock.on(AdminCreateUserCommand).resolves({});
  cognitoMock.on(AdminSetUserPasswordCommand).resolves({});
  cognitoMock.on(AdminDeleteUserCommand).resolves({});
  cognitoMock
    .on(AdminInitiateAuthCommand)
    .resolves({ AuthenticationResult: { IdToken: ID_TOKEN } });
});

describe("generatePassword", () => {
  it("has a lowercase letter, an uppercase letter, a digit, and a symbol", () => {
    const password = generatePassword();
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/[0-9]/);
    expect(password).toMatch(/[^A-Za-z0-9]/);
    expect(password.length).toBeGreaterThanOrEqual(32);
  });

  it("is different on each call", () => {
    expect(generatePassword()).not.toBe(generatePassword());
  });
});

describe("createTestUser", () => {
  it("creates a confirmed user with a verified reserved-domain address and sends no email", async () => {
    const user = await createTestUser(client, POOL, "CI Cook");

    const [create] = cognitoMock.commandCalls(AdminCreateUserCommand);
    const input = create?.args[0].input;
    expect(input?.UserPoolId).toBe(POOL.userPoolId);
    expect(input?.MessageAction).toBe("SUPPRESS");
    expect(input?.Username).toMatch(/^ci-[0-9a-f-]{36}@example\.com$/);
    expect(input?.UserAttributes).toEqual([
      { Name: "email", Value: input?.Username },
      { Name: "email_verified", Value: "true" },
      { Name: "name", Value: "CI Cook" },
    ]);
    expect(user.username).toBe(input?.Username);
    expect(user.displayName).toBe("CI Cook");
  });

  it("gives each user a different address", async () => {
    const first = await createTestUser(client, POOL, "CI Cook");
    const second = await createTestUser(client, POOL, "CI Cook");
    expect(first.username).not.toBe(second.username);
  });

  it("sets a permanent password and signs in with the same password", async () => {
    await createTestUser(client, POOL, "CI Cook");

    const password = cognitoMock.commandCalls(AdminSetUserPasswordCommand)[0]?.args[0].input;
    expect(password?.Permanent).toBe(true);
    const auth = cognitoMock.commandCalls(AdminInitiateAuthCommand)[0]?.args[0].input;
    expect(auth?.AuthFlow).toBe("ADMIN_USER_PASSWORD_AUTH");
    expect(auth?.ClientId).toBe(POOL.clientId);
    expect(auth?.AuthParameters?.PASSWORD).toBe(password?.Password);
    expect(auth?.AuthParameters?.USERNAME).toBe(password?.Username);
  });

  it("returns the ID token and never the password", async () => {
    const user = await createTestUser(client, POOL, "CI Cook");
    const password = cognitoMock.commandCalls(AdminSetUserPasswordCommand)[0]?.args[0].input
      .Password;
    expect(user.idToken).toBe(ID_TOKEN);
    expect(JSON.stringify(user)).not.toContain(password);
  });

  it("deletes the user again when the sign-in fails", async () => {
    cognitoMock.on(AdminInitiateAuthCommand).rejects(new Error("NotAuthorizedException"));

    await expect(createTestUser(client, POOL, "CI Cook")).rejects.toThrow("NotAuthorizedException");

    const created = cognitoMock.commandCalls(AdminCreateUserCommand)[0]?.args[0].input.Username;
    const deleted = cognitoMock.commandCalls(AdminDeleteUserCommand)[0]?.args[0].input;
    expect(deleted).toEqual({ UserPoolId: POOL.userPoolId, Username: created });
  });

  it("fails when Cognito returns no ID token", async () => {
    cognitoMock.on(AdminInitiateAuthCommand).resolves({ ChallengeName: "NEW_PASSWORD_REQUIRED" });
    await expect(createTestUser(client, POOL, "CI Cook")).rejects.toThrow("no ID token");
    expect(cognitoMock.commandCalls(AdminDeleteUserCommand)).toHaveLength(1);
  });
});

describe("deleteTestUser", () => {
  it("deletes the user from the pool", async () => {
    await deleteTestUser(client, POOL.userPoolId, "ci-user@example.com");
    expect(cognitoMock.commandCalls(AdminDeleteUserCommand)[0]?.args[0].input).toEqual({
      UserPoolId: POOL.userPoolId,
      Username: "ci-user@example.com",
    });
  });
});

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("deleteOwnedRecipes", () => {
  it("reads every page of the user's recipes and deletes each recipe with the user's token", async () => {
    const calls: { method: string; url: string; authorization: string | null }[] = [];
    const fetchStub = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, authorization: new Headers(init?.headers).get("Authorization") });
      if (method === "DELETE") return jsonResponse(200, { message: "Recipe deleted" });
      // The list shrinks as the recipes go, so every read is a first page.
      const listReads = calls.filter((call) => call.method === "GET").length;
      if (listReads === 1) return jsonResponse(200, { items: [{ recipeId: "a" }, { recipeId: "b" }] });
      if (listReads === 2) return jsonResponse(200, { items: [{ recipeId: "c" }] });
      return jsonResponse(200, { items: [] });
    });

    const deleted = await deleteOwnedRecipes(`${API_URL}/`, ID_TOKEN, fetchStub);

    expect(deleted).toBe(3);
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.url)).toEqual([
      `${API_URL}/recipes/a`,
      `${API_URL}/recipes/b`,
      `${API_URL}/recipes/c`,
    ]);
    expect(calls.every((call) => call.authorization === ID_TOKEN)).toBe(true);
    expect(calls[0]?.url).toBe(`${API_URL}/me/recipes?pageSize=50`);
  });

  it("stops when a page is empty", async () => {
    const fetchStub = vi.fn(async () => jsonResponse(200, { items: [] }));
    expect(await deleteOwnedRecipes(API_URL, ID_TOKEN, fetchStub)).toBe(0);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("stops when the list fails, so that a broken API cannot loop forever", async () => {
    const fetchStub = vi.fn(async () => jsonResponse(500, { error: "Internal server error" }));
    expect(await deleteOwnedRecipes(API_URL, ID_TOKEN, fetchStub)).toBe(0);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("stops when no recipe of a page could be deleted", async () => {
    const fetchStub = vi.fn(async (_input: string | URL | Request, init?: RequestInit) =>
      init?.method === "DELETE"
        ? jsonResponse(500, { error: "Internal server error" })
        : jsonResponse(200, { items: [{ recipeId: "a" }] }),
    );
    expect(await deleteOwnedRecipes(API_URL, ID_TOKEN, fetchStub)).toBe(0);
    // One list read and one failed delete: no second read of the same page.
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });
});

describe("runWithTestUsers", () => {
  const users: TestUser[] = [
    { username: "ci-1@example.com", displayName: "CI Cook", idToken: "token-1" },
    { username: "ci-2@example.com", displayName: "CI Guest", idToken: "token-2" },
  ];

  const dependencies = (statuses: number[]) => {
    const order: string[] = [];
    const environments: Record<string, string | undefined>[] = [];
    let created = 0;
    const deps: TestUserDependencies = {
      createUser: async (displayName) => {
        order.push(`create ${displayName}`);
        const user = users[created];
        created += 1;
        if (!user) throw new Error("unexpected user");
        return user;
      },
      deleteUser: async (username) => {
        order.push(`delete ${username}`);
      },
      deleteRecipes: async (idToken) => {
        order.push(`recipes ${idToken}`);
        return 0;
      },
      runCommand: (command, environment) => {
        order.push(`run ${command}`);
        environments.push(environment);
        return statuses.shift() ?? 0;
      },
    };
    return { deps, order, environments };
  };

  it("runs each command with the two tokens in its environment", async () => {
    const { deps, environments } = dependencies([0, 0]);
    const status = await runWithTestUsers(["first", "second"], deps);
    expect(status).toBe(0);
    expect(environments).toEqual([
      { ID_TOKEN: "token-1", ID_TOKEN_OTHER: "token-2" },
      { ID_TOKEN: "token-1", ID_TOKEN_OTHER: "token-2" },
    ]);
  });

  it("removes the recipes of each user before it deletes the users", async () => {
    const { deps, order } = dependencies([0]);
    await runWithTestUsers(["only"], deps);
    expect(order).toEqual([
      "create CI Cook",
      "create CI Guest",
      "run only",
      "recipes token-1",
      "recipes token-2",
      "delete ci-1@example.com",
      "delete ci-2@example.com",
    ]);
  });

  it("stops at the first command that fails, cleans up, and returns its status", async () => {
    const { deps, order } = dependencies([3, 0]);
    const status = await runWithTestUsers(["first", "second"], deps);
    expect(status).toBe(3);
    expect(order).not.toContain("run second");
    expect(order).toContain("delete ci-1@example.com");
    expect(order).toContain("delete ci-2@example.com");
  });

  it("deletes the first user when the second user cannot be created", async () => {
    const { deps, order } = dependencies([]);
    const createUser = deps.createUser;
    deps.createUser = async (displayName) => {
      if (displayName === "CI Guest") throw new Error("LimitExceededException");
      return createUser(displayName);
    };
    await expect(runWithTestUsers(["never"], deps)).rejects.toThrow("LimitExceededException");
    expect(order).not.toContain("run never");
    expect(order).toContain("delete ci-1@example.com");
  });

  it("still deletes the users when the recipe cleanup fails", async () => {
    const { deps, order } = dependencies([0]);
    deps.deleteRecipes = async () => {
      throw new Error("network");
    };
    const status = await runWithTestUsers(["only"], deps);
    expect(status).toBe(0);
    expect(order).toContain("delete ci-1@example.com");
    expect(order).toContain("delete ci-2@example.com");
  });
});
