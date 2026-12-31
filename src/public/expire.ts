import { updateTag } from "next/cache";
import { PUBLIC_TAG } from "./cache-tags";

/**
 * Runs a member's change, then expires the public pages, for every instance: the next visit waits for fresh data,
 * so what a member removed is gone at once. To wrap around any command that can change something public, before the
 * action redirects.
 *
 * Every public page is expired, not only those of the pack: the home page, the list of packs and the sitemap count
 * the items of all. A change that found nothing to do expires them too, so that doing it again repairs a failed
 * expiry; so does one that threw, since what it wrote before may be saved. A caller without a session expires
 * nothing.
 */
export async function changePublicPages<Result extends { status: string }>(change: () => Promise<Result>): Promise<Result> {
  let result: Result;
  try {
    result = await change();
  } catch (error) {
    updateTag(PUBLIC_TAG);
    throw error;
  }
  if (result.status !== "forbidden") {
    updateTag(PUBLIC_TAG);
  }
  return result;
}
