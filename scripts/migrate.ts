import "./load-env";
import path from "node:path";
import { migrationUrl, runMigrations } from "../src/db/migrate";

async function main(): Promise<void> {
  const target = migrationUrl(process.env);
  if (!target) {
    console.error("DATABASE_URL is not set");
    process.exitCode = 1;
    return;
  }

  try {
    await runMigrations(target.url, path.resolve("drizzle"));
    console.log(`Migrations applied (connection: ${target.from})`);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    const reason = cause instanceof Error ? cause : error;
    console.error(`Migration failed: ${reason instanceof Error ? reason.message : String(reason)}`);
    process.exitCode = 1;
  }
}

void main();
