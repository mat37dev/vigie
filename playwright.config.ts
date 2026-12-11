import { defineConfig, devices } from "@playwright/test";

/**
 * The end-to-end smoke test. It expects an empty, reachable Postgres and a built application:
 *
 *   DATABASE_URL=postgres://… BETTER_AUTH_SECRET=<32+ characters> BETTER_AUTH_URL=http://127.0.0.1:3100 \
 *   PACKS_DIR=e2e/fixtures/packs npm run build && npm run test:e2e
 *
 * The application is served on the address of `BETTER_AUTH_URL`, which must be a plain-HTTP loopback address.
 */
const baseURL = process.env.BETTER_AUTH_URL;
if (!baseURL) {
  throw new Error("Set BETTER_AUTH_URL, such as http://127.0.0.1:3100, before running the end-to-end test");
}
const { hostname, port } = new URL(baseURL);

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // The steps of the spec build on one another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Started before the global setup, so the page it waits for must not need the database.
    command: `npm run start -- --hostname ${hostname} --port ${port}`,
    url: `${baseURL}/fr/login`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
