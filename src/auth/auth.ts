import { type BetterAuthOptions, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { type Db, getDb } from "@/db/client";
import { safeLogger } from "./logger";
import { readIpAddressOptions, usesSecureCookies } from "./network";
import * as authSchema from "@/db/auth-schema";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
const SECRET_MIN_LENGTH = 32;
const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 30;
const SIGN_IN_WINDOW_SECONDS = 300;
const SIGN_IN_MAX_ATTEMPTS = 5;

export type CreateAuthOptions = {
  /**
   * Opens e-mail sign-up and lets the caller set the handle. Only for trusted
   * server-side code such as `scripts/create-user.ts`; the application itself
   * never enables it.
   */
  allowSignUp?: boolean;
  /** Database to use instead of the shared one, for tests. */
  db?: Db;
  /** Replaces the application's logger, so tests can capture what the library reports. */
  logger?: BetterAuthOptions["logger"];
};

function readSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < SECRET_MIN_LENGTH) {
    throw new Error(`BETTER_AUTH_SECRET must be at least ${SECRET_MIN_LENGTH} characters long`);
  }
  return secret;
}

function buildAuth(options: CreateAuthOptions) {
  const allowSignUp = options.allowSignUp === true;
  return betterAuth({
    secret: readSecret(),
    database: drizzleAdapter(options.db ?? getDb(), { provider: "pg", schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !allowSignUp,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      // Creating a user must not leave a session behind.
      autoSignIn: false,
    },
    user: {
      additionalFields: {
        handle: { type: "string", required: true, input: allowSignUp },
      },
    },
    session: { expiresIn: SESSION_LIFETIME_SECONDS },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/sign-in/email": { window: SIGN_IN_WINDOW_SECONDS, max: SIGN_IN_MAX_ATTEMPTS },
        // The current password is checked here too: the same limit keeps it from being guessed.
        "/change-password": { window: SIGN_IN_WINDOW_SECONDS, max: SIGN_IN_MAX_ATTEMPTS },
      },
    },
    advanced: { useSecureCookies: usesSecureCookies(), ipAddress: readIpAddressOptions() },
    logger: options.logger ?? safeLogger,
    telemetry: { enabled: false },
    plugins: [nextCookies()],
  });
}

export type Auth = ReturnType<typeof buildAuth>;

/**
 * Builds an auth instance. Throws when `BETTER_AUTH_SECRET` is missing or too short, or when `BETTER_AUTH_URL`,
 * `IP_ADDRESS_HEADERS` or `TRUSTED_PROXIES` is malformed.
 */
export function createAuth(options: CreateAuthOptions = {}): Auth {
  return buildAuth(options);
}

let shared: Auth | undefined;

/** The application's auth instance, created on first use. Sign-up is closed. */
export function getAuth(): Auth {
  shared ??= createAuth();
  return shared;
}
