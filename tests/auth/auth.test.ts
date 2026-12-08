import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "@/auth/auth";
import { getSessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { user } from "@/db/auth-schema";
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

beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", TEST_SECRET);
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

  it("a handle supplied by a client in a sign-up body is refused", async () => {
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

    const cookie = response.headers
      .getSetCookie()
      .map((entry) => entry.split(";")[0])
      .join("; ");
    expect(cookie).not.toBe("");

    const sessionUser = await getSessionUser(new Headers({ cookie }), auth);
    expect(sessionUser).toEqual({
      id: expect.any(String),
      email: MEMBER.email,
      name: MEMBER.name,
      handle: MEMBER.handle,
    });
  });

  it("a wrong password is refused", async () => {
    await createMember();
    const auth = createAuth({ db });

    const response = await auth.handler(signIn("not the right password"));

    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("sign-in is limited to 5 attempts per 300 seconds", async () => {
    await createMember();
    const auth = createAuth({ db });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      statuses.push((await auth.handler(signIn("not the right password"))).status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("createAuth throws when the secret is shorter than 32 characters", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "too-short");

    expect(() => createAuth({ db })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("getSessionUser returns null without a session cookie", async () => {
    const auth = createAuth({ db });

    expect(await getSessionUser(new Headers(), auth)).toBeNull();
  });
});
