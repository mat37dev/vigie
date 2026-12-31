import { getDb } from "@/db/client";
import { publicEntry } from "./cache-entry";
import { listPublicPacks, type PublicPackSummary } from "./queries";

/*
 * Apart from `cached.ts`, whose functions build on it: the packs are the one thing every public page reads.
 */

/** Every pack, archived ones included: one entry says which pack ids exist and what their pages are made of. */
export async function cachedPacks(): Promise<PublicPackSummary[]> {
  "use cache: remote";
  publicEntry();
  return listPublicPacks(getDb(), { archived: true });
}
