import { loginPath } from "@/auth/session";
import type { CommandDeps } from "@/inbox/commands";
import { listPacks } from "@/inbox/queries";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { DISCARD_REASONS, type DiscardReason } from "@/inbox/reasons";
import { csvDocument, csvPercentage, csvScore } from "./csv";
import { listReadjustment, parseDirection, parseSort, parseWindow, type ReadjustmentRow, sortReadjustment } from "./readjustment";
import { listTermReadjustment, type TermReadjustment } from "./terms";

/** The words of the file, in the locale of the address. */
export type ReadjustmentCsvTexts = {
  source: string;
  collected: string;
  filtered: string;
  missed: string;
  shared: string;
  discarded: string;
  retained: string;
  expired: string;
  /** With its unit, since the rates are written as plain numbers. */
  rate: string;
  /** The number of sheets the next two figures stand on. */
  sheets: string;
  score: string;
  /** With its unit, like the rate. */
  highImpact: string;
  lowYield: string;
  removed: string;
  /** The name of the source of the items added by hand. */
  manual: string;
  yes: string;
  reasons: Record<DiscardReason | "none", string>;
  term: string;
  fewItems: string;
  termRemoved: string;
  /** Names of the last two lines: the sorted items that count for no term, and why. */
  unrecorded: string;
  ungated: string;
};

/** A day as `YYYY-MM-DD`, in the display time zone. */
function isoDay(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DISPLAY_TIME_ZONE }).format(date);
}

/** The name of the file, such as `vigie-salesforce-readjustment-30d-2026-12-09.csv`. */
export function readjustmentCsvFilename(packId: string, days: number, now: Date): string {
  return `vigie-${packId}-readjustment-${days}d-${isoDay(now)}.csv`;
}

/**
 * The page as a CSV document, with the same values and the rates as plain numbers: the sources in the order given
 * with the split of their discard reasons, then, after an empty line, the terms, then the sorted items that no term
 * counts.
 */
export function readjustmentCsv(
  rows: readonly ReadjustmentRow[],
  terms: TermReadjustment,
  texts: ReadjustmentCsvTexts,
): string {
  const reasons = [...DISCARD_REASONS, "none"] as const;
  const header = [
    texts.source,
    texts.collected,
    texts.filtered,
    texts.missed,
    texts.shared,
    texts.discarded,
    texts.retained,
    texts.expired,
    texts.rate,
    texts.sheets,
    texts.score,
    texts.highImpact,
    texts.lowYield,
    texts.removed,
    ...reasons.map((reason) => `${texts.discarded}: ${texts.reasons[reason]}`),
  ];
  return csvDocument(header, [
    ...rows.map((row) => [
      row.manual ? texts.manual : row.name,
      row.collected,
      row.filtered,
      row.missed,
      row.shared,
      row.discarded,
      row.retained,
      row.expired,
      csvPercentage(row.rate),
      row.sheets,
      csvScore(row.score),
      csvPercentage(row.highImpactRate),
      row.lowYield ? texts.yes : "",
      row.removedAt ? isoDay(row.removedAt) : "",
      ...reasons.map((reason) => row.reasons[reason]),
    ]),
    [],
    [texts.term, texts.discarded, texts.retained, texts.rate, texts.fewItems, texts.termRemoved],
    ...terms.rows.map((row) => [
      row.term,
      row.discarded,
      row.retained,
      csvPercentage(row.rate),
      row.fewItems ? texts.yes : "",
      row.removed ? texts.yes : "",
    ]),
    [],
    [texts.unrecorded, terms.unrecorded],
    [texts.ungated, terms.ungated],
  ]);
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
  const [words, sources, terms] = await Promise.all([
    texts(),
    listReadjustment(deps.db, pack.id, { days, now }),
    listTermReadjustment(deps.db, pack, { days, now }),
  ]);
  const rows = sortReadjustment(sources, sort, dir, (row) => (row.manual ? words.manual : row.name));
  return new Response(readjustmentCsv(rows, terms, words), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${readjustmentCsvFilename(pack.id, days, now)}"`,
      // Private figures: never kept by a shared cache.
      "Cache-Control": "private, no-store",
    },
  });
}
