import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // Each test starts its own in-memory database; on a busy machine that alone can take several seconds.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
