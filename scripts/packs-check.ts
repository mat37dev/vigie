// First, so that SEC_CONTACT can come from `.env`.
import "./load-env";
import { checkPack, renderCheck } from "../src/collect/check";
import { connectors } from "../src/collect/connectors";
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

  const wanted = process.argv[2];
  if (wanted === undefined && packs.length === 0) {
    console.log("0 packs");
    return;
  }
  const selected = wanted === undefined ? packs : packs.filter((pack) => pack.config.id === wanted);
  if (selected.length === 0) {
    const known = packs.map((pack) => pack.config.id).join(", ") || "none";
    console.error(`Unknown pack "${wanted}". Available packs: ${known}`);
    process.exitCode = 1;
    return;
  }

  for (const [index, pack] of selected.entries()) {
    if (index > 0) console.log("");
    if (selected.length > 1) console.log(`# ${pack.config.id}`);
    const rows = await checkPack(pack, { connectors, fetch, now: () => new Date() });
    console.log(renderCheck(rows));
  }
}

void main();
