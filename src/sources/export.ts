import { loginPath } from "@/auth/session";
import type { CommandDeps } from "@/inbox/commands";
import { listPacks } from "@/inbox/queries";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { formatRate } from "@/public/method";
import { csvDocument } from "./csv";
import { listReadjustment, parseDirection, parseSort, parseWindow, type ReadjustmentRow, sortReadjustment } from "./readjustment";

/** The words of the file, in the locale of the address. */
export type ReadjustmentCsvTexts = {
  source: string;
  collected: string;
  filtered: string;
  shared: string;
  discarded: string;
  retained: string;
  expired: string;
  rate: string;
  lowYield: string;
  removed: string;
  /** The name of the source of the items added by hand. */
  manual: string;
  yes: string;
};

/** A day as `YYYY-MM-DD`, in the display time zone. */
function isoDay(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DISPLAY_TIME_ZONE }).format(date);
}

/** The name of the file, such as `vigie-salesforce-readjustment-30d-2026-12-09.csv`. */
export function readjustmentCsvFilename(packId: string, days: number, now: Date): string {
  return `vigie-${packId}-readjustment-${days}d-${isoDay(now)}.csv`;
}

/** The table as a CSV document, in the order given: the same columns and values as the page. */
export function readjustmentCsv(rows: readonly ReadjustmentRow[], texts: ReadjustmentCsvTexts, locale: string): string {
  const header = [
    texts.source,
    texts.collected,
    texts.filtered,
    texts.shared,
    texts.discarded,
    texts.retained,
    texts.expired,
    texts.rate,
    texts.lowYield,
    texts.removed,
  ];
  return csvDocument(
    header,
    rows.map((row) => [
      row.manual ? texts.manual : row.name,
      row.collected,
      row.filtered,
      row.shared,
      row.discarded,
      row.retained,
      row.expired,
      formatRate(row.rate, locale),
      row.lowYield ? texts.yes : "",
      row.removedAt ? isoDay(row.removedAt) : "",
    ]),
  );
}

/**
 * The CSV export of a view of the readjustment table, for a signed-in member. The session is checked first:
 * without one nothing is read and the caller is sent to the login page. An unknown pack is not found.
 */
export async function readjustmentCsvResponse(
  deps: CommandDeps,
  {
    locale,
    query,
    now,
    texts,
  }: { locale: string; query: URLSearchParams; now: Date; texts: () => Promise<ReadjustmentCsvTexts> },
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
  const days = parseWindow(query.get("window"));
  const sort = parseSort(query.get("sort"));
  const dir = parseDirection(query.get("dir"), sort);
  const words = await texts();
  const rows = sortReadjustment(await listReadjustment(deps.db, pack.id, { days, now }), sort, dir, (row) =>
    row.manual ? words.manual : row.name,
  );
  return new Response(readjustmentCsv(rows, words, locale), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${readjustmentCsvFilename(pack.id, days, now)}"`,
      // Private figures: never kept by a shared cache.
      "Cache-Control": "private, no-store",
    },
  });
}
