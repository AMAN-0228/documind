import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Integration tests need Postgres + Redis; they run with `pnpm test:int` (vitest.int.config.ts).
    exclude: ["src/**/*.int.test.ts", "node_modules/**"],
    environment: "node",
  },
});
