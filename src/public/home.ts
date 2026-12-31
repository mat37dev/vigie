import type { Db } from "@/db/client";
import { type LatestPublicItem, listLatestPublicItems, listPublicPacks, type PublicPackSummary } from "./queries";
import { listShowcase, type ShowcaseItem } from "./showcase";

/** How many items of its official feed the card of a pack shows on the home page. */
export const HOME_FEED_ITEMS = 3;

/** The card of a pack on the home page: the item the team kept last, and the latest of its official feed. */
export type HomeCard = { pack: PublicPackSummary; featured: LatestPublicItem | null; feed: ShowcaseItem[] };

/** One card per pack still followed, in the order of `listPublicPacks`; a caller that already read the packs passes them. */
export async function getHomeCards(db: Db, known?: PublicPackSummary[]): Promise<HomeCard[]> {
  const packs = known ?? (await listPublicPacks(db));
  return Promise.all(
    packs.map(async (pack) => {
      const [[featured], feed] = await Promise.all([
        listLatestPublicItems(db, 1, pack.id),
        listShowcase(db, { packId: pack.id, page: 1, limit: HOME_FEED_ITEMS, withTotal: false }),
      ]);
      return { pack, featured: featured ?? null, feed: feed.items };
    }),
  );
}
