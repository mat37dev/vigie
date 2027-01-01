import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { localized } from "@/inbox/format";
import { packFeedResponse } from "@/public/feed";
import { siteOrigin } from "@/public/metadata";
import { requestFeedItems, requestPack } from "@/public/request";

/**
 * The RSS feed of a pack, in the locale of the address: its retained items, digests and articles, for feed
 * readers; with `?axis=`, the retained items of this axis alone. Its path ends in `.xml`, which the proxy skips like every file: the locale comes from the path alone.
 */
export async function GET(request: Request, { params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) {
    return new Response("Not found", { status: 404 });
  }
  const t = await getTranslations({ locale, namespace: "PublicFeed" });
  const origin = siteOrigin();
  return packFeedResponse({
    loadPack: requestPack,
    listItems: (pack, texts, axis) => requestFeedItems(pack.id, locale, origin, texts, axis),
    locale,
    id,
    query: new URL(request.url).searchParams,
    origin,
    texts: async (pack, axis) => {
      const name = localized(pack.config.name, locale);
      return {
        title: axis ? t("axisTitle", { name, axis: localized(axis.name, locale) }) : t("title", { name }),
        digest: t("digest"),
        article: t("article"),
      };
    },
  });
}
