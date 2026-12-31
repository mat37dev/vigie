import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { getSessionUser } from "@/auth/session";
import { getDb } from "@/db/client";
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
        return {
          source: t("source"),
          collected: t("collected"),
          filtered: t("filtered"),
          shared: t("shared"),
          discarded: t("discarded"),
          retained: t("retained"),
          expired: t("expired"),
          rate: t("rate"),
          lowYield: t("lowYield"),
          removed: t("removed"),
          manual: t("manual"),
          yes: t("yes"),
        };
      },
    },
  );
}
