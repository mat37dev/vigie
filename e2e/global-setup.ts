import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { USER_EMAIL, USER_HANDLE, USER_NAME, USER_PASSWORD } from "./constants";
import { startFeedServer, stopFeedServer } from "./feed-server";

/** Runs an npm script and rejects, with its output, when it fails. The output of a good run stays quiet. */
function npmRun(script: string, env: Record<string, string> = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    // `shell: true` finds npm.cmd on Windows; the command line is a constant.
    const child = spawn(`npm run ${script}`, { shell: true, env: { ...process.env, ...env } });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`npm run ${script} exited with code ${code}\n${output}`)),
    );
  });
}

function requireEnv(...names: string[]): void {
  const missing = names.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Set ${missing.join(", ")} before running the end-to-end test (see playwright.config.ts)`);
  }
}

/**
 * Prepares an empty database for the test: migrate (twice at once), create the test user, collect the local feed. Playwright
 * has already started the application (its `webServer`), which only reads the database when it serves a page.
 * Returns the teardown, which stops the feed and removes the temporary password file.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  requireEnv("DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "PACKS_DIR");

  const feed: Server = await startFeedServer();
  const dir = await mkdtemp(path.join(tmpdir(), "vigie-e2e-"));
  const teardown = async () => {
    await stopFeedServer(feed);
    await rm(dir, { recursive: true, force: true });
  };

  try {
    const passwordFile = path.join(dir, "password.txt");
    await writeFile(passwordFile, `${USER_PASSWORD}\n`, { mode: 0o600 });

    // Two runs at once on the empty database, as when a deployment and the scheduled collection start together:
    // the lock makes the second wait for the first, which would otherwise fail on the tables being created.
    await Promise.all([npmRun("db:migrate"), npmRun("db:migrate")]);
    await npmRun("user:create", {
      USER_EMAIL,
      USER_NAME,
      USER_HANDLE,
      PASSWORD_FILE: passwordFile,
    });
    // The feed is served by this process, so the collector must run beside it, not inside it.
    await npmRun("collect");
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
