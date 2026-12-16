import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: "es2023",
    sourcemap: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    restoreMocks: true,
    // Unit tests never read real configuration: fixed values keep them offline.
    env: {
      VITE_API_URL: "https://api.test.invalid",
      VITE_USER_POOL_ID: "us-east-1_TESTPOOL",
      VITE_USER_POOL_CLIENT_ID: "testclientid",
      VITE_AUTH_MODE: "mock",
    },
  },
});
