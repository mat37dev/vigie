// Not the package root, which also loads its sign-in helpers.
import { attachDatabasePool } from "@vercel/functions/db-connections";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "./schema";

/** Database handle shared by the node-postgres and PGlite drivers. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Connections of one process, shared by the requests it serves at once. A member page sends up to 14 queries
 * together: the last ones wait for a few milliseconds. On Vercel each instance has its own pool, so the total is this
 * times the instances; a Neon pooled address takes 10,000 clients, a direct one about 100 on the smallest compute.
 */
export const POOL_MAX = 10;

/** How long an unused connection stays open. On Vercel it is also how long the instance stays awake after a query. */
export const POOL_IDLE_MS = 5_000;

let pool: Pool | undefined;
let db: Db | undefined;

export function getDb(): Db {
  if (!db) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    pool = new Pool({ connectionString, max: POOL_MAX, idleTimeoutMillis: POOL_IDLE_MS });
    // A suspended Vercel function runs no timer: its idle connections would stay open on the server. This keeps the
    // instance awake until the pool has closed them. Anywhere else it does nothing.
    attachDatabasePool(pool);
    // Without a listener, an error on an idle connection (a server restart, a dropped link) is an unhandled
    // 'error' event: it ends the process and prints the client object, host and user included.
    pool.on("error", (error) => {
      console.error(`[db] idle connection error: ${error.message.replace(/\s+/g, " ").trim()}`);
    });
    db = drizzle(pool, { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  const current = pool;
  pool = undefined;
  db = undefined;
  await current?.end();
}
