import "./load-env";
import { appendFile } from "node:fs/promises";
import { purgeAuthRows } from "../src/auth/purge";
import { connectors } from "../src/collect/connectors";
import { renderReport } from "../src/collect/report";
import { describeError, exitCodeFor, runCollect } from "../src/collect/run";
import { syncPacks } from "../src/collect/sync";
import { closeDb, getDb } from "../src/db/client";
import { packsDir } from "../src/packs/dir";
import { loadPacks } from "../src/packs/load";
import { PackError } from "../src/packs/schema";

async function main(): Promise<void> {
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

    // Housekeeping that rides on the scheduled run. A failure here must not hide the result of the collection.
    try {
      const purged = await purgeAuthRows(db, new Date());
      console.log(`Purged ${purged.sessions} expired sessions and ${purged.rateLimits} old rate-limit rows`);
    } catch (error) {
      console.error(`Could not purge the sign-in tables: ${describeError(error)}`);
    }
  } catch (error) {
    console.error(describeError(error));
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main();
