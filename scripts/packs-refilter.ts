// First, so that DATABASE_URL can come from `.env`.
import "./load-env";
import { describeError } from "../src/collect/run";
import { parseRefilterArgs, renderRefilter, runRefilter } from "../src/collect/refilter";
import { closeDb, getDb } from "../src/db/client";
import { packsDir } from "../src/packs/dir";
import { loadPacks } from "../src/packs/load";
import { PackError } from "../src/packs/schema";
import { refreshPublicPages } from "../src/public/refresh";

const USAGE = "Usage: npm run packs:refilter -- <pack> [--apply]";

async function main(): Promise<void> {
  const args = parseRefilterArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(`${args.message}\n${USAGE}`);
    process.exitCode = 1;
    return;
  }

  let packs;
  try {
    packs = await loadPacks(packsDir());
  } catch (error) {
    if (error instanceof PackError) {
      console.error(`${error.file}: ${error.message}`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
    return;
  }
  const pack = packs.find((candidate) => candidate.config.id === args.packId);
  if (!pack) {
    const known = packs.map((candidate) => candidate.config.id).join(", ") || "none";
    console.error(`Unknown pack "${args.packId}". Available packs: ${known}`);
    process.exitCode = 1;
    return;
  }

  try {
    const plan = await runRefilter(getDb(), pack, args.apply);
    console.log(renderRefilter(plan, args.apply ? "applied" : "dry-run"));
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
