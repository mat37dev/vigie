import { hasLocale } from "next-intl";
import { connection } from "next/server";
import { routing } from "@/i18n/routing";
import { cachedPreview } from "./cached-preview";
import type { PreviewTexts } from "./preview";

/**
 * The response of the address of a preview image. `load` gives the texts, or null when the page does not exist or
 * is not public: the address then answers like any that names nothing. The image is asked again each time, since a
 * copy kept by a browser or a host would outlive a withdrawal; it comes from the cache of the site.
 *
 * Apart from `request.ts`, which gives the texts: every public page loads that module, and none needs the drawing.
 */
export async function previewResponse(locale: string, load: () => Promise<PreviewTexts | null>): Promise<Response> {
  const texts = hasLocale(routing.locales, locale) ? await load() : null;
  if (!texts) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  await connection();
  return new Response(new Uint8Array(await cachedPreview(texts)), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=0, must-revalidate" },
  });
}
