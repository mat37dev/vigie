import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { localized } from "@/inbox/format";
import { packFeedResponse } from "@/public/feed";
import { siteOrigin } from "@/public/metadata";
import { requestFeedItems, requestPack } from "@/public/request";

/**
 * The RSS feed of a pack, in the locale of the address: its retained items, digests and articles, for feed
 * readers. Its path ends in `.xml`, which the proxy skips like every file: the locale comes from the path alone.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) {
    return new Response("Not found", { status: 404 });
  }
  const t = await getTranslations({ locale, namespace: "PublicFeed" });
  const origin = siteOrigin();
  return packFeedResponse({
    loadPack: requestPack,
    listItems: (pack, texts) => requestFeedItems(pack.id, locale, origin, texts),
    locale,
    id,
    origin,
    texts: async (pack) => ({ title: t("title", { name: localized(pack.config.name, locale) }), digest: t("digest"), article: t("article") }),
  });
}
