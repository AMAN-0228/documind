import { defineConfig } from "vitest/config";

/**
 * Integration tests: real Postgres (documind_test) and Redis (database 1).
 * Files run one at a time because they share the database and truncate it between tests.
 */
export default defineConfig({
  test: {
    include: ["src/**/*.int.test.ts"],
    environment: "node",
    globalSetup: ["./test/int/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
