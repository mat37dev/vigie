import "./load-env";
import { spawn } from "node:child_process";
import { DEFAULT_COLLECT_TIMES, nextRunAt, parseTimes } from "../src/collect/schedule";

/**
 * Runs `npm run collect` at the times of `COLLECT_TIMES` (UTC, default 05:17, 11:17 and 17:17, as on GitHub
 * Actions), and once at start unless `COLLECT_AT_START=false`. For a host without cron, such as the `scheduler`
 * service of compose.yaml. Each run is a child process, so a failed run never stops the next one, and runs never
 * overlap. Everything goes to the standard output.
 */

function collect(): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "--silent", "collect"], { stdio: "inherit" });
    child.on("error", (error) => {
      console.error(`Cannot start the collection: ${error.message}`);
      resolve(1);
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function run(): Promise<void> {
  console.log(`Collection started at ${new Date().toISOString()}`);
  const code = await collect();
  console.log(code === 0 ? "Collection done" : `Collection ended with exit code ${code}`);
}

function sleepUntil(date: Date): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, date.getTime() - Date.now())));
}

async function main(): Promise<void> {
  let times: number[];
  try {
    times = parseTimes(process.env.COLLECT_TIMES?.trim() || DEFAULT_COLLECT_TIMES);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return;
  }

  if (process.env.COLLECT_AT_START?.trim().toLowerCase() !== "false") {
    await run();
  }
  for (;;) {
    const next = nextRunAt(new Date(), times);
    console.log(`Next collection at ${next.toISOString()}`);
    await sleepUntil(next);
    await run();
  }
}

void main();
