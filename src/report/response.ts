import { loginPath } from "@/auth/session";
import type { CommandDeps } from "@/inbox/commands";
import { listPacks } from "@/inbox/queries";
import type { DayPeriod } from "@/stats/period";
import { reportCsv } from "./csv";
import { reportDocument } from "./document";
import { reportMarkdown } from "./markdown";
import type { ReportFormat } from "./paths";
import { loadReport, readReportPeriod } from "./queries";
import type { ReportWords } from "./words";

const FILES: Record<ReportFormat, { type: string; extension: string }> = {
  csv: { type: "text/csv; charset=utf-8", extension: "csv" },
  markdown: { type: "text/markdown; charset=utf-8", extension: "md" },
};

/** Such as `vigie-salesforce-report-2026-12-08-2026-12-31-fr.md`. */
function filename(packId: string, { from, to }: DayPeriod, locale: string, format: ReportFormat): string {
  return `vigie-${packId}-report-${from}-${to}-${locale}.${FILES[format].extension}`;
}

/**
 * The report as a file, for a signed-in member. The session is checked first: without one nothing is read and the
 * caller is sent to the login page. An unknown pack is not found, and a wrong period is refused.
 */
export async function reportFileResponse(
  deps: CommandDeps,
  {
    format,
    locale,
    query,
    now,
    origin,
    words,
  }: {
    format: ReportFormat;
    locale: string;
    query: URLSearchParams;
    now: Date;
    origin: string;
    words: () => Promise<ReportWords>;
  },
): Promise<Response> {
  const user = await deps.getUser();
  if (!user) {
    return new Response(null, { status: 303, headers: { Location: loginPath(locale), "Cache-Control": "no-store" } });
  }
  const requested = query.get("pack");
  const pack = (await listPacks(deps.db)).find((candidate) => candidate.id === requested);
  if (!pack) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const asked = { from: query.get("from") ?? undefined, to: query.get("to") ?? undefined };
  const { from, to, error } = await readReportPeriod(deps.db, pack.id, asked, now);
  if (error) {
    return new Response("Bad period", { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const period = { from, to };
  const [texts, report] = await Promise.all([words(), loadReport(deps.db, pack, { period, now })]);
  const body =
    format === "csv"
      ? reportCsv(report, { locale, words: texts })
      : reportMarkdown(reportDocument(report, { locale, origin, words: texts }));
  return new Response(body, {
    headers: {
      "Content-Type": FILES[format].type,
      "Content-Disposition": `attachment; filename="${filename(pack.id, period, locale, format)}"`,
      // Private figures: never kept by a shared cache.
      "Cache-Control": "private, no-store",
    },
  });
}
