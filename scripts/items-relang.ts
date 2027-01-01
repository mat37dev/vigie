// First, so that DATABASE_URL can come from `.env`.
import "./load-env";
import { parseRelangArgs, renderRelang, runRelang } from "../src/collect/relang";
import { describeError } from "../src/collect/run";
import { closeDb, getDb } from "../src/db/client";
import { refreshPublicPages } from "../src/public/refresh";

const USAGE = "Usage: npm run items:relang [-- --apply]";

async function main(): Promise<void> {
  const args = parseRelangArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(`${args.message}\n${USAGE}`);
    process.exitCode = 1;
    return;
  }

  try {
    const plan = await runRelang(getDb(), args.apply);
    console.log(renderRelang(plan, args.apply ? "applied" : "dry-run"));
  } catch (error) {
    console.error(describeError(error));
    process.exitCode = 1;
  } finally {
    await closeDb();
    if (args.apply) {
      await refreshPublicPages({ env: process.env, fetch, log: console.log, warn: console.warn });
    }
  }
}

void main();
