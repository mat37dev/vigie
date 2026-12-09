import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CreateAuthOptions, createAuth as createLoggedAuth } from "@/auth/auth";
import { getSessionUser, loginPath } from "@/auth/session";
import type { Db } from "@/db/client";
import { session, user } from "@/db/auth-schema";
import { closeTestDb, createTestDb } from "../helpers/db";

const TEST_SECRET = "test-only-secret-with-at-least-32-characters";
const ORIGIN = "http://localhost:3000";
const MEMBER = {
  email: "member@example.com",
  name: "Test Member",
  handle: "test-member",
  password: "correct horse battery",
};

let db: Db;
/** What the library reported during the current test, as "level: message". */
let logs: string[];

/** An auth instance whose log output is collected in `logs` instead of the console. */
function createAuth(options: CreateAuthOptions = {}) {
  return createLoggedAuth({
    ...options,
    logger: { log: (level, message) => void logs.push(`${level}: ${message}`) },
  });
}

beforeEach(async () => {
  logs = [];
  vi.stubEnv("BETTER_AUTH_SECRET", TEST_SECRET);
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  db = await createTestDb();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeTestDb(db);
});

function post(path: string, body: unknown): Request {
  return new Request(`${ORIGIN}/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "x-forwarded-for": "203.0.113.7",
    },
    body: JSON.stringify(body),
  });
}

function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");
}

function signIn(password: string): Request {
  return post("/sign-in/email", { email: MEMBER.email, password });
}

async function createMember(): Promise<void> {
  const open = createAuth({ allowSignUp: true, db });
  await open.api.signUpEmail({ body: MEMBER });
}

describe("auth", () => {
  it("sign-up through the API is refused", async () => {
    const auth = createAuth({ db });
    const body = { email: MEMBER.email, name: MEMBER.name, password: MEMBER.password };

    const response = await auth.handler(post("/sign-up/email", body));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
    expect(await db.select().from(user)).toHaveLength(0);
  });

  it("sign-up is refused when the body carries a handle too", async () => {
    const auth = createAuth({ db });

    const response = await auth.handler(post("/sign-up/email", MEMBER));

    expect(response.status).toBe(400);
    expect(await db.select().from(user)).toHaveLength(0);
  });

  it("a user created with allowSignUp can sign in and carries its handle", async () => {
    await createMember();
    const auth = createAuth({ db });

    const response = await auth.handler(signIn(MEMBER.password));
    expect(response.status).toBe(200);

    const cookie = cookieOf(response);
    expect(cookie).not.toBe("");

    const sessionUser = await getSessionUser(new Headers({ cookie }), auth);
    expect(sessionUser).toEqual({
      id: expect.any(String),
      email: MEMBER.email,
      name: MEMBER.name,
      handle: MEMBER.handle,
    });
  });

  it("a signed-in user cannot change its own handle", async () => {
    await createMember();
    const auth = createAuth({ db });
    const cookie = cookieOf(await auth.handler(signIn(MEMBER.password)));

    const request = post("/update-user", { handle: "someone-else" });
    request.headers.set("cookie", cookie);
    const response = await auth.handler(request);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "FIELD_NOT_ALLOWED" });
    const [row] = await db.select({ handle: user.handle }).from(user);
    expect(row?.handle).toBe(MEMBER.handle);
  });

  it("two users cannot share a handle, whatever its case", async () => {
    await createMember();
    const open = createAuth({ allowSignUp: true, db });

    await expect(
      open.api.signUpEmail({
        body: { ...MEMBER, email: "other@example.com", handle: MEMBER.handle.toUpperCase() },
      }),
    ).rejects.toThrow();

    expect(await db.select().from(user)).toHaveLength(1);
    expect(logs).toContainEqual(expect.stringMatching(/^error: Failed to create user/));
  });

  it("creating a user leaves no session behind", async () => {
    await createMember();

    expect(await db.select().from(session)).toHaveLength(0);
  });

  it("a wrong password is refused", async () => {
    await createMember();
    const auth = createAuth({ db });

    const response = await auth.handler(signIn("not the right password"));

    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(logs).toEqual(["warn: Invalid password"]);
  });

  it("sign-in is limited to 5 attempts per 300 seconds", async () => {
    await createMember();
    const auth = createAuth({ db });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      statuses.push((await auth.handler(signIn("not the right password"))).status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect(logs).toEqual(Array(5).fill("warn: Invalid password"));
  });

  it("behind trusted proxies, the limit counts the address the last proxy saw, not the spoofable start", async () => {
    vi.stubEnv("TRUSTED_PROXIES", "10.0.0.2");
    await createMember();
    const auth = createAuth({ db });
    const fromProxy = (chain: string) => {
      const request = signIn("not the right password");
      request.headers.set("x-forwarded-for", chain);
      return request;
    };

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      // A client rotating the address it writes itself stays one client.
      statuses.push((await auth.handler(fromProxy(`198.51.100.${attempt}, 203.0.113.7`))).status);
    }
    const otherClient = await auth.handler(fromProxy("203.0.113.8"));

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect(otherClient.status).toBe(401);
  });

  it("the client address can come from another header", async () => {
    vi.stubEnv("IP_ADDRESS_HEADERS", "x-real-ip");
    await createMember();
    const auth = createAuth({ db });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const request = signIn("not the right password");
      // X-Forwarded-For is no longer read: changing it does not help.
      request.headers.set("x-forwarded-for", `198.51.100.${attempt}`);
      request.headers.set("x-real-ip", "203.0.113.7");
      statuses.push((await auth.handler(request)).status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("session cookies follow the scheme of BETTER_AUTH_URL", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await createMember();

    const overHttp = await createAuth({ db }).handler(signIn(MEMBER.password));
    expect(overHttp.headers.getSetCookie().join("\n")).not.toMatch(/Secure/i);

    const httpsOrigin = "https://vigie.example.org";
    vi.stubEnv("BETTER_AUTH_URL", httpsOrigin);
    const request = new Request(`${httpsOrigin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: httpsOrigin, "x-forwarded-for": "203.0.113.7" },
      body: JSON.stringify({ email: MEMBER.email, password: MEMBER.password }),
    });
    const overHttps = await createAuth({ db }).handler(request);
    const cookies = overHttps.headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/^__Secure-/);
      expect(cookie).toMatch(/; Secure/i);
    }
  });

  it("createAuth throws on a malformed trusted proxy", () => {
    vi.stubEnv("TRUSTED_PROXIES", "proxy.local");

    expect(() => createAuth({ db })).toThrow(/TRUSTED_PROXIES/);
  });

  it("createAuth throws when the secret is shorter than 32 characters", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "too-short");

    expect(() => createAuth({ db })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("getSessionUser returns null without a session cookie", async () => {
    const auth = createAuth({ db });

    expect(await getSessionUser(new Headers(), auth)).toBeNull();
  });

  it("loginPath falls back to the default locale for an unknown segment", () => {
    expect(loginPath("en")).toBe("/en/login");
    expect(loginPath("fr")).toBe("/fr/login");
    expect(loginPath("//evil.example")).toBe("/fr/login");
    expect(loginPath("")).toBe("/fr/login");
  });
});
