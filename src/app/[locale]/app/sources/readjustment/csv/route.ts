import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { getSessionUser } from "@/auth/session";
import { getDb } from "@/db/client";
import { DISCARD_REASONS, type DiscardReason } from "@/inbox/reasons";
import { routing } from "@/i18n/routing";
import { readjustmentCsvResponse } from "@/sources/export";

/** The CSV export of the readjustment table of a pack, for a signed-in member, with French headers in French. */
export async function GET(request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    return new Response("Not found", { status: 404 });
  }
  await connection();
  return readjustmentCsvResponse(
    { db: getDb(), getUser: () => getSessionUser(request.headers) },
    {
      locale,
      query: new URL(request.url).searchParams,
      now: new Date(),
      texts: async () => {
        const t = await getTranslations({ locale, namespace: "Readjustment" });
        const reasonWord = await getTranslations({ locale, namespace: "DiscardReasons" });
        const reasonWords = DISCARD_REASONS.map((reason) => [reason, reasonWord(reason)]);
        return {
          source: t("source"),
          collected: t("collected"),
          filtered: t("filtered"),
          missed: t("missed"),
          shared: t("shared"),
          discarded: t("discarded"),
          retained: t("retained"),
          expired: t("expired"),
          rate: t("csvRate"),
          sheets: t("csvSheets"),
          score: t("score"),
          highImpact: t("csvHighImpact"),
          lowYield: t("lowYield"),
          removed: t("removed"),
          manual: t("manual"),
          yes: t("yes"),
          reasons: { ...(Object.fromEntries(reasonWords) as Record<DiscardReason, string>), none: t("noReason") },
          term: t("term"),
          fewItems: t("fewItems"),
          termRemoved: t("termRemoved"),
          unrecorded: t("csvUnrecorded"),
          ungated: t("csvUngated"),
        };
      },
    },
  );
}
