import type { ReactNode } from "react";
import { packsDir } from "@/packs/dir";
import { listPackIds } from "@/packs/ids";

/** Stands in for the packs when there are none: the build refuses an empty list. Not a pack id, so "not found". */
const NO_PACK = "_";

/**
 * The packs whose page frames are built ahead, for all the tabs. They come from the pack files, not from the
 * database, which a build may not reach or may find empty. A pack added later works the same, its frame made at the
 * first visit.
 */
export async function generateStaticParams(): Promise<Array<{ id: string }>> {
  const ids = await listPackIds(packsDir());
  return (ids.length > 0 ? ids : [NO_PACK]).map((id) => ({ id }));
}

export default function PackLayout({ children }: { children: ReactNode }) {
  return children;
}
