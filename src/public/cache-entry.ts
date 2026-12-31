import { cacheLife, cacheTag } from "next/cache";
import { packTag, PUBLIC_TAG } from "./cache-tags";

/**
 * How long an entry lives without being expired, in seconds. The changes expire the entries themselves
 * (`changePublicPages`, `/api/revalidate`): this is the safety net, for a call that failed. Past `revalidate` a
 * visit starts a refresh, past `expire` it waits for one, so nothing removed is ever shown longer than `expire`.
 * `stale` is what a browser may reuse without asking, 30 seconds at least for Next.js.
 */
const PUBLIC_LIFE = { stale: 30, revalidate: 15 * 60, expire: 30 * 60 };

/** Says how the entry being filled is expired. Called first by every cached function, with its pack if it has one. */
export function publicEntry(packId?: string): void {
  cacheLife(PUBLIC_LIFE);
  cacheTag(PUBLIC_TAG, ...(packId === undefined ? [] : [packTag(packId)]));
}
