import { configDefaults, defineConfig } from "vitest/config";
import base, { postgresTests } from "./vitest.config.mjs";

/** The tests that need several connections at once: `npm run test:postgres`, with TEST_DATABASE_URL. */
export default defineConfig({
  ...base,
  test: { ...base.test, include: [postgresTests], exclude: configDefaults.exclude },
});
