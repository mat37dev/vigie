import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

/*
 * Migrations run from several places (a developer machine, the scheduled collection, the host's build), so two
 * runs can start at the same time. Each run takes a lock in the database first; a second run waits for the
 * first and then finds nothing left to apply.
 *
 * The lock belongs to the database session, so it needs a direct connection: through a pooler in transaction
 * mode, each statement may go to another server connection and the lock would be left behind on one of them.
 */

/** Key of the advisory lock that serialises migration runs, the same for every copy of the app. */
const LOCK_KEY = "vigie.migrations";
/** How long a run waits for another one before giving up. */
const LOCK_TIMEOUT = "5min";

export type MigrationUrl = { url: string; from: string };

/**
 * The address to migrate with: `MIGRATION_DATABASE_URL` when it is set, else `DATABASE_URL`. A Neon pooled
 * address (its host ends its first label with `-pooler`) is turned into the direct address of the same
 * database, as Neon documents it. Null when neither is set.
 */
export function migrationUrl(env: Readonly<Record<string, string | undefined>>): MigrationUrl | null {
  const explicit = env.MIGRATION_DATABASE_URL?.trim();
  if (explicit) return { url: explicit, from: "MIGRATION_DATABASE_URL" };

  const url = env.DATABASE_URL?.trim();
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, from: "DATABASE_URL" };
  }
  const [first, ...rest] = parsed.hostname.split(".");
  if (rest.length === 0 || !first.endsWith("-pooler")) return { url, from: "DATABASE_URL" };
  parsed.hostname = [first.slice(0, -"-pooler".length), ...rest].join(".");
  return { url: parsed.href, from: "DATABASE_URL, without its connection pooler" };
}

/** Apply the pending migrations of `folder`, one run at a time across every process that uses this function. */
export async function runMigrations(url: string, folder: string): Promise<void> {
  const client = new Client({ connectionString: url });
  // Without a listener, a connection error while the run waits is an unhandled 'error' event.
  client.on("error", (error) => {
    console.error(`[db] connection error: ${error.message.replace(/\s+/g, " ").trim()}`);
  });
  await client.connect();
  try {
    await client.query(`set lock_timeout = '${LOCK_TIMEOUT}'`);
    await client.query("select pg_advisory_lock(hashtext($1))", [LOCK_KEY]);
    try {
      await migrate(drizzle(client), { migrationsFolder: folder });
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [LOCK_KEY]);
    }
  } finally {
    await client.end();
  }
}
