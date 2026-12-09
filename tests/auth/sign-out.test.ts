import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "@/auth/auth";
import { formatLogLine } from "@/auth/logger";
import { signOutVerified } from "@/auth/sign-out";
import { session } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { closeTestDb, createTestDb } from "../helpers/db";

const MEMBER = { email: "member@example.com", name: "Member", handle: "member", password: "correct horse battery" };

let db: Db;

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "test-only-secret-with-at-least-32-characters");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  db = await createTestDb();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeTestDb(db);
});

/** Creates the member, signs in and returns the cookie header of the new session. */
async function signedInCookie(auth: ReturnType<typeof createAuth>): Promise<Headers> {
  await createAuth({ allowSignUp: true, db }).api.signUpEmail({ body: MEMBER });
  const response = await auth.api.signInEmail({
    body: { email: MEMBER.email, password: MEMBER.password },
    asResponse: true,
  });
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

async function blockSessionDeletion(): Promise<void> {
  await db.execute(sql`
    create function refuse_session_delete() returns trigger as $$
    begin raise exception 'deletion refused'; end;
    $$ language plpgsql`);
  await db.execute(sql`
    create trigger refuse_session_delete before delete on session
    for each row execute function refuse_session_delete()`);
}

describe("signOutVerified", () => {
  it("reports success and removes the session when the deletion works", async () => {
    const auth = createAuth({ db, logger: { log: () => undefined } });
    const headers = await signedInCookie(auth);

    expect(await signOutVerified(auth, headers)).toBe(true);
    expect(await db.select().from(session)).toHaveLength(0);
  });

  it("reports failure when the session row could not be deleted, although the library says it worked", async () => {
    const logs: string[] = [];
    const auth = createAuth({ db, logger: { log: (level, message) => void logs.push(`${level}: ${message}`) } });
    const headers = await signedInCookie(auth);
    await blockSessionDeletion();

    // The library alone reports success here and leaves the session valid.
    expect((await auth.api.signOut({ headers })).success).toBe(true);
    expect(await auth.api.getSession({ headers })).not.toBeNull();

    expect(await signOutVerified(auth, headers)).toBe(false);
    expect(await db.select().from(session)).toHaveLength(1);
    expect(logs).toContain("error: Failed to delete session from database");
  });

  it("keeps the session token out of the log line the application prints", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(line));
    // No logger option: the application's own logger is in use.
    const auth = createAuth({ db });
    const headers = await signedInCookie(auth);
    const [{ token }] = await db.select({ token: session.token }).from(session);
    await blockSessionDeletion();

    await signOutVerified(auth, headers);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("ERROR [Better Auth]: Failed to delete session from database");
    expect(lines[0]).toContain("deletion refused");
    expect(lines.join("\n")).not.toContain(token);
    expect(lines.join("\n")).not.toContain(decodeURIComponent(headers.get("cookie") ?? "").split("=")[1]);
    expect(lines.join("\n")).not.toContain("params:");
  });
});

describe("formatLogLine", () => {
  it("prints the level, the message and the root cause without query parameters", () => {
    const cause = new Error('insert failed\nparams: secret-value, other');
    const wrapped = new Error('Failed query: insert into "user" values ($1)\nparams: secret-value', { cause });

    const line = formatLogLine("error", "Failed to create user", [wrapped]);

    expect(line).toMatch(/ERROR \[Better Auth\]: Failed to create user \(Error: insert failed\)$/);
    expect(line).not.toContain("secret-value");
  });

  it("strips parameters from an error that has no cause", () => {
    const line = formatLogLine("warn", "Query failed", [new Error('Failed query: select 1\nparams: abc123')]);

    expect(line).not.toContain("abc123");
    expect(line).toContain("Failed query: select 1");
  });

  it("leaves out arguments that are not errors", () => {
    const line = formatLogLine("warn", "Invalid password", [{ email: "member@example.com", token: "abc123" }, "abc123"]);

    expect(line).toMatch(/WARN \[Better Auth\]: Invalid password \(2 detail\(s\) omitted\)$/);
    expect(line).not.toContain("abc123");
    expect(line).not.toContain("member@example.com");
  });

  it("prints just the message when there is nothing else", () => {
    expect(formatLogLine("info", "Ready", [])).toMatch(/INFO \[Better Auth\]: Ready$/);
  });
});
