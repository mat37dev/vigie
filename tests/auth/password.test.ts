import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Auth, createAuth } from "@/auth/auth";
import { changePassword, checkNewPassword } from "@/auth/password";
import { getSessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { session, user } from "@/db/auth-schema";
import { closeTestDb, createTestDb } from "../helpers/db";

const ORIGIN = "http://localhost:3000";
const MEMBER = { email: "member@example.com", name: "Test Member", handle: "test-member", password: "correct horse battery" };
const NEW_PASSWORD = "a brand new passphrase";

let db: Db;
let auth: Auth;

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "test-only-secret-with-at-least-32-characters");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  db = await createTestDb();
  await createAuth({ allowSignUp: true, db, logger: { log: () => undefined } }).api.signUpEmail({ body: MEMBER });
  auth = createAuth({ db, logger: { log: () => undefined } });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeTestDb(db);
});

/** The headers of a page request from this browser, with its cookies. */
function browser(cookie = ""): Headers {
  const headers = new Headers({ origin: ORIGIN, "x-forwarded-for": "203.0.113.7", host: "localhost:3000" });
  if (cookie) {
    headers.set("cookie", cookie);
  }
  return headers;
}

function cookieOf(setCookie: string[]): string {
  return setCookie.map((entry) => entry.split(";")[0]).join("; ");
}

async function signIn(password: string): Promise<Response> {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": "198.51.100.1" },
      body: JSON.stringify({ email: MEMBER.email, password }),
    }),
  );
}

async function sessionCookie(): Promise<string> {
  const response = await signIn(MEMBER.password);
  expect(response.status).toBe(200);
  return cookieOf(response.headers.getSetCookie());
}

async function sessionCount(): Promise<number> {
  const [member] = await db.select({ id: user.id }).from(user).where(eq(user.email, MEMBER.email));
  return (await db.select().from(session).where(eq(session.userId, member.id))).length;
}

describe("checkNewPassword", () => {
  it("applies the length rule of the account script, then compares the two", () => {
    expect(checkNewPassword("short", "short")).toBe("length");
    expect(checkNewPassword("x".repeat(129), "x".repeat(129))).toBe("length");
    expect(checkNewPassword(NEW_PASSWORD, `${NEW_PASSWORD} `)).toBe("mismatch");
    expect(checkNewPassword(NEW_PASSWORD, NEW_PASSWORD)).toBeNull();
  });
});

describe("changePassword", () => {
  it("changes the password and signs out the other sessions, keeping this browser signed in", async () => {
    const here = await sessionCookie();
    await sessionCookie();
    expect(await sessionCount()).toBe(2);

    const result = await changePassword(auth, browser(here), { current: MEMBER.password, next: NEW_PASSWORD, confirm: NEW_PASSWORD });

    expect(result).toBe("done");
    // Only the session of this browser is left, and it still works.
    expect(await sessionCount()).toBe(1);
    expect((await getSessionUser(browser(here), auth))?.email).toBe(MEMBER.email);
    expect((await signIn(MEMBER.password)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
  });

  it("refuses a wrong current password and changes nothing", async () => {
    const here = await sessionCookie();

    const result = await changePassword(auth, browser(here), { current: "not the password", next: NEW_PASSWORD, confirm: NEW_PASSWORD });

    expect(result).toBe("wrongCurrent");
    expect((await signIn(MEMBER.password)).status).toBe(200);
  });

  it("checks the new password before asking the library", async () => {
    const here = await sessionCookie();
    const spy = vi.spyOn(auth, "handler");

    expect(await changePassword(auth, browser(here), { current: MEMBER.password, next: "short", confirm: "short" })).toBe("length");
    expect(
      await changePassword(auth, browser(here), { current: MEMBER.password, next: NEW_PASSWORD, confirm: "something else entirely" }),
    ).toBe("mismatch");
    expect(await changePassword(auth, browser(here), { current: null, next: undefined, confirm: 3 })).toBe("length");
    expect(spy).not.toHaveBeenCalled();
  });

  it("is limited to 5 attempts per 300 seconds", async () => {
    const here = await sessionCookie();

    const statuses: string[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const input = { current: "not the password", next: NEW_PASSWORD, confirm: NEW_PASSWORD };
      statuses.push(await changePassword(auth, browser(here), input));
    }

    expect(statuses).toEqual([...Array(5).fill("wrongCurrent"), "rateLimited"]);
  });

  it("needs a session", async () => {
    const result = await changePassword(auth, browser(), { current: MEMBER.password, next: NEW_PASSWORD, confirm: NEW_PASSWORD });

    expect(result).toBe("signedOut");
  });
});
