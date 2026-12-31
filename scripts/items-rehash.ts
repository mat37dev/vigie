// First, so that DATABASE_URL can come from `.env`.
import "./load-env";
import { parseRehashArgs, renderRehash, runRehash } from "../src/collect/rehash";
import { describeError } from "../src/collect/run";
import { closeDb, getDb } from "../src/db/client";

const USAGE = "Usage: npm run items:rehash [-- --apply]";

async function main(): Promise<void> {
  const args = parseRehashArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(`${args.message}\n${USAGE}`);
    process.exitCode = 1;
    return;
  }

  try {
    const plan = await runRehash(getDb(), args.apply);
    console.log(renderRehash(plan, args.apply ? "applied" : "dry-run"));
  } catch (error) {
    console.error(describeError(error));
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main();
