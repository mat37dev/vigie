/** Values shared by the setup, the feed and the spec. Everything here is a throwaway test value. */

/** Port of the local feed; `e2e/fixtures/packs/smoke/sources.yml` points at the same one. */
export const FEED_PORT = 4010;

export const USER_EMAIL = "smoke@example.com";
export const USER_NAME = "Smoke Test";
/** The owner of the fixture source, in `e2e/fixtures/packs/smoke/sources.yml`. */
export const USER_HANDLE = "smoke-user";
export const USER_PASSWORD = "smoke-test-password";

/** The feed items, newest first, which is also the order of the inbox. `age` is in hours. */
export const FEED_ITEMS = [
  { title: "Smoke fixture alpha: sandbox refresh checklist", slug: "alpha", age: 2 },
  { title: "Smoke fixture bravo: reading a release note", slug: "bravo", age: 20 },
  { title: "Smoke fixture charlie: testing a flow", slug: "charlie", age: 40 },
] as const;
