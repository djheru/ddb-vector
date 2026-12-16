/**
 * Runs shell commands as two short-lived Cognito users of a deployed stage.
 * Each command gets `ID_TOKEN` and `ID_TOKEN_OTHER` in its environment. The
 * users and the recipes that they created are deleted when the commands end,
 * also when one of them fails.
 *
 * Usage:
 *   USER_POOL_ID=... USER_POOL_CLIENT_ID=... API_URL=https://... \
 *     npx tsx scripts/with-test-users.ts 'npx tsx scripts/smoke.ts' ['<command>' ...]
 *
 * Put each command in single quotes. The shell of this script then expands
 * `$ID_TOKEN`; the calling shell must not, because it does not have the value.
 *
 * The caller needs AdminCreateUser, AdminSetUserPassword, AdminInitiateAuth,
 * and AdminDeleteUser on the pool. The pipeline has them for the Dev pool only.
 */
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { spawnSync } from "node:child_process";
import {
  createTestUser,
  deleteOwnedRecipes,
  deleteTestUser,
  runWithTestUsers,
} from "./test-users";

const FAILURE_STATUS = 1;

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(FAILURE_STATUS);
  }
  return value;
};

const pool = {
  userPoolId: requireEnv("USER_POOL_ID"),
  clientId: requireEnv("USER_POOL_CLIENT_ID"),
};
const apiUrl = requireEnv("API_URL");
const commands = process.argv.slice(2);
if (commands.length === 0) {
  console.error("Give at least one command to run");
  process.exit(FAILURE_STATUS);
}

const client = new CognitoIdentityProviderClient({});

const status = await runWithTestUsers(commands, {
  createUser: (displayName) => createTestUser(client, pool, displayName),
  deleteUser: (username) => deleteTestUser(client, pool.userPoolId, username),
  deleteRecipes: (idToken) => deleteOwnedRecipes(apiUrl, idToken),
  runCommand: (command, environment) => {
    const result = spawnSync("bash", ["-c", command], {
      stdio: "inherit",
      env: { ...process.env, ...environment },
    });
    // A command that a signal ended has no status.
    return result.status ?? FAILURE_STATUS;
  },
});

process.exit(status);
