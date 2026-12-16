/**
 * Short-lived Cognito users for the checks that run against a deployed stage.
 * The REST API accepts a write only with the ID token of a signed-in user, so
 * the smoke script and Schemathesis need real tokens.
 *
 * The password of a test user exists only in memory. This module never prints
 * it, never stores it, and never returns it.
 */
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import type { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { randomBytes, randomUUID } from "node:crypto";

export interface TestUserPool {
  readonly userPoolId: string;
  /** An app client that allows ADMIN_USER_PASSWORD_AUTH (non-prod stages only). */
  readonly clientId: string;
}

export interface TestUser {
  /** The email address that the user signs in with. */
  readonly username: string;
  readonly displayName: string;
  /** The value of the Authorization header of a REST request. */
  readonly idToken: string;
}

const PASSWORD_RANDOM_BYTES = 32;
// One character of each class that the password policy of the pool requires.
// The random part alone can lack a class.
const PASSWORD_POLICY_SUFFIX = "aA1!";
// example.com is reserved (RFC 2606): no mailbox exists, and no email is sent.
const TEST_EMAIL_DOMAIN = "example.com";
const OWNED_RECIPES_PAGE_SIZE = 50;
/** Upper limit of list reads in one cleanup. It stops a loop on a broken API. */
const MAX_CLEANUP_ROUNDS = 40;
const HTTP_OK = 200;

export const generatePassword = (): string =>
  `${randomBytes(PASSWORD_RANDOM_BYTES).toString("base64url")}${PASSWORD_POLICY_SUFFIX}`;

export const deleteTestUser = async (
  client: CognitoIdentityProviderClient,
  userPoolId: string,
  username: string,
): Promise<void> => {
  await client.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }));
};

/**
 * Creates a confirmed user and signs it in. Cognito sends no message, because
 * the address is not real. When a step after the creation fails, the user is
 * deleted again before the error goes to the caller.
 */
export const createTestUser = async (
  client: CognitoIdentityProviderClient,
  pool: TestUserPool,
  displayName: string,
): Promise<TestUser> => {
  const username = `ci-${randomUUID()}@${TEST_EMAIL_DOMAIN}`;
  const password = generatePassword();

  await client.send(
    new AdminCreateUserCommand({
      UserPoolId: pool.userPoolId,
      Username: username,
      MessageAction: "SUPPRESS",
      UserAttributes: [
        { Name: "email", Value: username },
        { Name: "email_verified", Value: "true" },
        { Name: "name", Value: displayName },
      ],
    }),
  );

  try {
    // A permanent password moves the user out of FORCE_CHANGE_PASSWORD.
    await client.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: pool.userPoolId,
        Username: username,
        Password: password,
        Permanent: true,
      }),
    );
    const auth = await client.send(
      new AdminInitiateAuthCommand({
        UserPoolId: pool.userPoolId,
        ClientId: pool.clientId,
        AuthFlow: "ADMIN_USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: username, PASSWORD: password },
      }),
    );
    const idToken = auth.AuthenticationResult?.IdToken;
    if (!idToken) {
      throw new Error("Cognito returned no ID token for the test user");
    }
    return { username, displayName, idToken };
  } catch (error) {
    await deleteTestUser(client, pool.userPoolId, username).catch(() => undefined);
    throw error;
  }
};

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/**
 * Deletes every recipe that the user owns and returns the number deleted.
 * Schemathesis creates recipes through POST /recipes; this removes them. A
 * deleted recipe takes its comments, ratings, and image with it.
 */
export const deleteOwnedRecipes = async (
  apiUrl: string,
  idToken: string,
  fetchImpl: Fetch = fetch,
): Promise<number> => {
  const base = apiUrl.replace(/\/$/, "");
  const headers = { Authorization: idToken };
  let deleted = 0;

  for (let round = 0; round < MAX_CLEANUP_ROUNDS; round += 1) {
    // The list shrinks as the recipes go, so each read asks for the first page.
    const page = await fetchImpl(`${base}/me/recipes?pageSize=${OWNED_RECIPES_PAGE_SIZE}`, {
      headers,
    });
    if (page.status !== HTTP_OK) return deleted;
    const body = (await page.json()) as { items?: { recipeId?: string }[] };
    const recipeIds = (body.items ?? []).flatMap((item) => (item.recipeId ? [item.recipeId] : []));
    if (recipeIds.length === 0) return deleted;

    let deletedThisRound = 0;
    for (const recipeId of recipeIds) {
      const response = await fetchImpl(`${base}/recipes/${recipeId}`, {
        method: "DELETE",
        headers,
      });
      await response.text();
      if (response.status === HTTP_OK) deletedThisRound += 1;
    }
    // No progress means that the same page would come back again.
    if (deletedThisRound === 0) return deleted;
    deleted += deletedThisRound;
  }
  return deleted;
};

export interface TestUserDependencies {
  createUser: (displayName: string) => Promise<TestUser>;
  deleteUser: (username: string) => Promise<void>;
  deleteRecipes: (idToken: string) => Promise<number>;
  /** Runs one shell command with the extra environment and returns its exit status. */
  runCommand: (command: string, environment: Record<string, string>) => number;
}

const PRIMARY_USER_NAME = "CI Cook";
const SECOND_USER_NAME = "CI Guest";

/**
 * Creates two users, runs the commands in order with `ID_TOKEN` (the first
 * user) and `ID_TOKEN_OTHER` (the second user) in their environment, and
 * removes the users and their recipes when the commands end or fail. Returns
 * the status of the first command that failed, or 0.
 */
export const runWithTestUsers = async (
  commands: string[],
  deps: TestUserDependencies,
): Promise<number> => {
  const users: TestUser[] = [];
  try {
    users.push(await deps.createUser(PRIMARY_USER_NAME));
    users.push(await deps.createUser(SECOND_USER_NAME));
    const [primary, second] = users;
    if (!primary || !second) throw new Error("The test users were not created");
    const environment = { ID_TOKEN: primary.idToken, ID_TOKEN_OTHER: second.idToken };

    for (const command of commands) {
      const status = deps.runCommand(command, environment);
      if (status !== 0) return status;
    }
    return 0;
  } finally {
    // A cleanup failure must not hide the result of the commands, and one
    // failed step must not skip the next one.
    for (const user of users) {
      await deps.deleteRecipes(user.idToken).catch(() => undefined);
    }
    for (const user of users) {
      await deps.deleteUser(user.username).catch(() => undefined);
    }
  }
};
