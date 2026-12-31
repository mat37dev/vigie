import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

/** The tests that need a real Postgres server: they have a configuration of their own. */
export const postgresTests = "tests/postgres/**/*.test.ts";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, postgresTests],
    // Each test starts its own in-memory database; on a busy machine that alone can take several seconds.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
