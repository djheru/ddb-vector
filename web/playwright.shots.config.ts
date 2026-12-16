import { defineConfig, devices } from "@playwright/test";
import { baseUse, webServer } from "./playwright.config";

/** `npm run shots` writes review screenshots. It is not part of the test run. */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/screenshots.shots.ts",
  fullyParallel: true,
  reporter: "list",
  use: baseUse,
  projects: [{ name: "shots", use: { ...devices["Desktop Chrome"] } }],
  webServer,
});
