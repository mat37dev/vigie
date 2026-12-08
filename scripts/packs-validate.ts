import path from "node:path";
import { loadPacks } from "../src/packs/load";
import { PackError } from "../src/packs/schema";

async function main(): Promise<void> {
  try {
    const packs = await loadPacks(path.resolve("packs"));
    const sources = packs.reduce((total, pack) => total + pack.sources.length, 0);
    console.log(`${packs.length} packs, ${sources} sources`);
  } catch (error) {
    if (error instanceof PackError) {
      console.error(`${error.file}: ${error.message}`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  }
}

void main();
