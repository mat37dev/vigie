import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { routing } from "@/i18n/routing";
import { localized } from "@/inbox/format";
import { packCalendarIcs } from "@/public/calendar";
import { siteOrigin } from "@/public/metadata";
import { parsePackId } from "@/public/params";
import { getPublicPack } from "@/public/queries";

/**
 * The key dates of a pack as an iCalendar feed, in the locale of the address, for calendar apps to subscribe
 * to. Its path ends in `.ics`, which the proxy skips like every file: the locale comes from the path alone.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  const packId = parsePackId(id);
  if (!hasLocale(routing.locales, locale) || packId === null) {
    return new Response("Not found", { status: 404 });
  }
  await connection();
  const pack = await getPublicPack(getDb(), packId);
  if (!pack) {
    return new Response("Not found", { status: 404 });
  }
  const t = await getTranslations({ locale, namespace: "PublicCalendar" });
  const body = packCalendarIcs({
    pack,
    locale,
    origin: siteOrigin(),
    name: t("feedName", { name: localized(pack.config.name, locale) }),
    stamp: new Date(),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="vigie-${pack.id}-${locale}.ics"`,
      // Calendar apps poll the feed; the dates change only when the pack files do, at a collection.
      "Cache-Control": "public, max-age=3600",
    },
  });
}
