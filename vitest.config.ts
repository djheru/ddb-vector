import { defineConfig } from "vitest/config";

// The frontend in web/ has its own package and its own Vitest setup. This
// config keeps the backend run away from those files.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["web/**", "node_modules/**", "cdk.out/**"],
  },
});
