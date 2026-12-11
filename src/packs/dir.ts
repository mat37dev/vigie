import path from "node:path";

/**
 * The folder the packs are read from: `PACKS_DIR` when it is set (relative to the working directory, or
 * absolute), else `packs` of the working directory. Read at call time, so a script can load `.env` first.
 */
export function packsDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return path.resolve(env.PACKS_DIR?.trim() || "packs");
}
