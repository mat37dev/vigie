import { statSync } from "node:fs";
import path from "node:path";

/**
 * Load `<dir>/.env` into `process.env` when that file exists; returns whether it did. `process.loadEnvFile`
 * never overrides a variable that is already set, so the real environment always wins over the file. In CI
 * and on a host there is no `.env`, and nothing happens.
 */
export function loadDotEnv(dir: string = process.cwd()): boolean {
  const file = path.join(dir, ".env");
  try {
    if (!statSync(file).isFile()) return false;
  } catch {
    return false;
  }
  process.loadEnvFile(file);
  return true;
}
