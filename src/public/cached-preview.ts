import { cacheLife } from "next/cache";
import type { PreviewTexts } from "./preview";
import { drawPreview } from "./preview-image";

/** Thirty days, in seconds. */
const MONTH = 30 * 24 * 60 * 60;

/**
 * The preview image that says `texts`, drawn once for every instance of the site. Drawing is the only costly step,
 * and its result depends on nothing but the texts, which are the key of the entry: a corrected title is another
 * entry. So it has no tag, and a collection, which expires the public pages several times a day, leaves the images
 * as they are. Whether an image may be shown is decided before, at each request, by what gives the texts.
 */
export async function cachedPreview(texts: PreviewTexts): Promise<Uint8Array> {
  "use cache: remote";
  cacheLife({ stale: 30, revalidate: MONTH, expire: MONTH });
  return drawPreview(texts);
}
