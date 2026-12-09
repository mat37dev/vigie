import "./load-env";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { createAuth, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../src/auth/auth";
import { user } from "../src/db/auth-schema";
import { closeDb, getDb } from "../src/db/client";
import { githubLogin } from "../src/packs/schema";

const REQUIRED = ["USER_EMAIL", "USER_NAME", "USER_HANDLE", "PASSWORD_FILE"] as const;

class UsageError extends Error {}

function readInput(): Record<(typeof REQUIRED)[number], string> {
  const missing = REQUIRED.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new UsageError(`Missing environment variables: ${missing.join(", ")}`);
  }
  const handle = githubLogin.safeParse(process.env.USER_HANDLE!.trim());
  if (!handle.success) {
    throw new UsageError(`USER_HANDLE ${handle.error.issues[0]?.message ?? "is invalid"}`);
  }
  return {
    USER_EMAIL: process.env.USER_EMAIL!.trim().toLowerCase(),
    USER_NAME: process.env.USER_NAME!.trim(),
    // GitHub logins are case-insensitive: stored in lower case, unique ignoring case.
    USER_HANDLE: handle.data.toLowerCase(),
    PASSWORD_FILE: process.env.PASSWORD_FILE!.trim(),
  };
}

async function readPassword(file: string): Promise<string> {
  let content: string;
  try {
    content = await readFile(file, "utf8");
  } catch {
    throw new UsageError(`Cannot read the password file: ${file}`);
  }
  // Only the trailing line break an editor adds is removed.
  const password = content.replace(/\r?\n$/, "");
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new UsageError(
      `The password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters long`,
    );
  }
  return password;
}

async function main(): Promise<void> {
  // Only silences the library warning about a missing base URL: no request is served here.
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

  try {
    const input = readInput();
    const password = await readPassword(input.PASSWORD_FILE);

    const db = getDb();
    const existing = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, input.USER_EMAIL));
    if (existing.length > 0) {
      throw new UsageError(`A user with the e-mail ${input.USER_EMAIL} already exists`);
    }

    const sameHandle = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`lower(${user.handle}) = ${input.USER_HANDLE}`);
    if (sameHandle.length > 0) {
      throw new UsageError(`A user with the handle ${input.USER_HANDLE} already exists`);
    }

    // Sign-up is open on this instance only, which never serves requests.
    const auth = createAuth({ allowSignUp: true });
    const result = await auth.api.signUpEmail({
      body: {
        email: input.USER_EMAIL,
        name: input.USER_NAME,
        handle: input.USER_HANDLE,
        password,
      },
    });
    const [created] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, input.USER_EMAIL));
    // A duplicate e-mail that slipped past the pre-check is answered with a made-up user.
    if (created?.id !== result.user.id) {
      throw new UsageError("The user was not created");
    }
    console.log(`User created: ${input.USER_EMAIL} (${input.USER_HANDLE})`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main();
