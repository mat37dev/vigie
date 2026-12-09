import "./load-env";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { connectors } from "../src/collect/connectors";
import { renderReport } from "../src/collect/report";
import { describeError, exitCodeFor, runCollect } from "../src/collect/run";
import { syncPacks } from "../src/collect/sync";
import { closeDb, getDb } from "../src/db/client";
import { loadPacks } from "../src/packs/load";
import { PackError } from "../src/packs/schema";

async function main(): Promise<void> {
  let packs;
  try {
    packs = await loadPacks(path.resolve("packs"));
  } catch (error) {
    if (error instanceof PackError) {
      console.error(`${error.file}: ${error.message}`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
    return;
  }

  try {
    const db = getDb();
    await syncPacks(db, packs, new Date());
    const report = await runCollect(db, packs, { connectors, fetch, now: () => new Date() });

    console.log(renderReport(report, "text"));
    const summaryFile = process.env.GITHUB_STEP_SUMMARY;
    if (summaryFile) {
      await appendFile(summaryFile, `${renderReport(report, "markdown")}\n`);
    }
    process.exitCode = exitCodeFor(report);
  } catch (error) {
    console.error(describeError(error));
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main();
