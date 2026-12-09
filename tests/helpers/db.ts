import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { afterAll } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** A new, empty in-memory database with the real migration files applied. Takes seconds: see `createTestDb`. */
export async function createMigratedDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder });
  return db;
}

// Applying the migrations is by far the slowest part of a test, so it is done once, lazily, and every test
// gets a copy of the result. The module is loaded once per test worker (per test file).
let template: Promise<Db> | undefined;

/** A database of its own for one test: a copy of the migrated template, so tests cannot see each other. */
export async function createTestDb(): Promise<Db> {
  template ??= createMigratedDb();
  const source = (await template as unknown as { $client: PGlite }).$client;
  return drizzle((await source.clone()) as PGlite, { schema });
}

/** Releases the in-memory database created by `createTestDb`. */
export async function closeTestDb(db: Db): Promise<void> {
  await (db as unknown as { $client: PGlite }).$client.close();
}

// Registered when a test file first imports this module: nothing stays open once the file has run.
afterAll(async () => {
  const pending = template;
  template = undefined;
  if (pending) await closeTestDb(await pending);
});
