import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const CI_RETRIES = 2;
const SERVER_START_TIMEOUT_MS = 120_000;
const PHONE_SPECS = "**/mobile.spec.ts";

/**
 * The specs run against the Vite dev server with the mock auth client. Each
 * spec mocks the API with `page.route`, on the same origin as the app, so no
 * request leaves the machine and no AWS resource is needed.
 */
export const webServerEnv = {
  VITE_AUTH_MODE: "mock",
  VITE_API_URL: `${ORIGIN}/api`,
  VITE_USER_POOL_ID: "us-east-1_E2EPOOL",
  VITE_USER_POOL_CLIENT_ID: "e2eclientid",
} as const;

export const baseUse = {
  baseURL: ORIGIN,
  trace: "retain-on-failure",
} as const;

export const webServer = {
  command: `npm run dev -- --host 127.0.0.1 --port ${PORT} --strictPort`,
  url: ORIGIN,
  reuseExistingServer: !process.env.CI,
  timeout: SERVER_START_TIMEOUT_MS,
  env: webServerEnv,
} as const;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? CI_RETRIES : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: baseUse,
  projects: [
    // The three browser engines run the same specs. An engine can lack a
    // feature that another one has (`field-sizing`, the Screen Wake Lock API),
    // and the page must still work there.
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: PHONE_SPECS },
    { name: "firefox", use: { ...devices["Desktop Firefox"] }, testIgnore: PHONE_SPECS },
    { name: "webkit", use: { ...devices["Desktop Safari"] }, testIgnore: PHONE_SPECS },
    // A phone viewport with touch. Chromium, because it is the engine that
    // reports a coarse pointer under emulation, and the touch sizes depend on that.
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: PHONE_SPECS },
  ],
  webServer,
});
