import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { siteFeedResponse } from "@/public/feed";
import { siteOrigin } from "@/public/metadata";
import { requestSiteFeedItems } from "@/public/request";

/**
 * The RSS feed of the whole site, in the locale of the address: what the feeds of the packs still followed hold,
 * together. Like theirs, its path ends in `.xml`, which the proxy skips: the locale comes from the path alone.
 */
export async function GET(request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    return new Response("Not found", { status: 404 });
  }
  const t = await getTranslations({ locale, namespace: "PublicFeed" });
  const origin = siteOrigin();
  return siteFeedResponse({
    listItems: (texts) => requestSiteFeedItems(locale, origin, texts),
    locale,
    query: new URL(request.url).searchParams,
    origin,
    texts: { title: t("siteTitle"), description: t("siteDescription"), digest: t("digest"), article: t("article") },
  });
}
