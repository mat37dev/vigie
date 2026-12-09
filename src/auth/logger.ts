import type { BetterAuthOptions } from "better-auth";

type AuthLogger = NonNullable<BetterAuthOptions["logger"]>;
type LogFunction = NonNullable<AuthLogger["log"]>;
type LogLevel = Parameters<LogFunction>[0];

const DETAIL_MAX = 300;

/** The deepest error of a `cause` chain: a database driver wraps its error in one that repeats the query. */
function rootCause(error: Error): Error {
  let current = error;
  while (current.cause instanceof Error) {
    current = current.cause;
  }
  return current;
}

function describeError(error: Error): string {
  const root = rootCause(error);
  // A failed query's message ends with its bound parameters, which can be a session token or a password hash.
  const message = root.message.replace(/\s*params:[\s\S]*$/i, "").replace(/\s+/g, " ").trim();
  return `${root.name}: ${message}`.slice(0, DETAIL_MAX);
}

/**
 * One log line made of the level, the message and, for each error argument, its name and a bounded message
 * without query parameters. Any other argument (request or user objects, strings) is left out: it could carry
 * a token, a password or an e-mail address.
 */
export function formatLogLine(level: LogLevel, message: string, args: unknown[]): string {
  const details = args.filter((arg): arg is Error => arg instanceof Error).map(describeError);
  const omitted = args.length - details.length;
  const suffix = [...details, ...(omitted > 0 ? [`${omitted} detail(s) omitted`] : [])].join("; ");
  return `${new Date().toISOString()} ${level.toUpperCase()} [Better Auth]: ${message}${suffix ? ` (${suffix})` : ""}`;
}

/** The auth library's logger for the application: same levels as the default one, nothing sensitive in a line. */
export const safeLogger: AuthLogger = {
  log(level, message, ...args) {
    const line = formatLogLine(level, message, args);
    if (level === "error") {
      console.error(line);
    } else if (level === "warn") {
      console.warn(line);
    } else {
      console.log(line);
    }
  },
};
