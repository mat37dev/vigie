import { readdir } from "node:fs/promises";
import { parsePackId } from "@/public/params";

/**
 * The ids of the packs in the pack files, in order: the names of their folders, which `loadPacks` checks against
 * the files. Empty when the folder is missing or holds no pack.
 */
export async function listPackIds(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.flatMap((entry) => (entry.isDirectory() && parsePackId(entry.name) ? [entry.name] : [])).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}
