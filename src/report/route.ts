import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { getSessionUser } from "@/auth/session";
import { getDb } from "@/db/client";
import { routing } from "@/i18n/routing";
import { siteOrigin } from "@/public/metadata";
import type { ReportFormat } from "./paths";
import { reportFileResponse } from "./response";
import { loadReportWords } from "./words";

/** The words of the report in a locale. */
export const reportWords = (locale: string) => loadReportWords((namespace) => getTranslations({ locale, namespace }));

/** The handler of the address of one file of the report, in the language of the address. */
export function reportRoute(format: ReportFormat) {
  return async function GET(request: Request, { params }: { params: Promise<{ locale: string }> }): Promise<Response> {
    const { locale } = await params;
    if (!hasLocale(routing.locales, locale)) {
      return new Response("Not found", { status: 404 });
    }
    await connection();
    return reportFileResponse(
      { db: getDb(), getUser: () => getSessionUser(request.headers) },
      {
        format,
        locale,
        query: new URL(request.url).searchParams,
        now: new Date(),
        origin: siteOrigin(),
        words: () => reportWords(locale),
      },
    );
  };
}
