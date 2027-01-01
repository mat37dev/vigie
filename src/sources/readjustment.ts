import { and, asc, eq, gte, lt, lte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, type Source, sources, sourceStats } from "@/db/schema";
import { countMissesBySource } from "@/filter-sample/queries";
import { type DayPeriod, periodBounds } from "@/stats/period";
import { countDecisionsBySource, countReasonsBySource, noReasons, type ReasonCounts, retentionRate } from "./decisions";
import { gradeSheetsBySource, NO_GRADES, type SheetGrades } from "./sheets";

/*
 * The readjustment table of a pack: per source, over the last 30 or 90 days, what was collected and what the
 * members decided, so the sources that yield almost nothing stand out and can be replaced.
 */

/** The windows the table offers, in days. */
export const READJUSTMENT_WINDOWS = [30, 90] as const;
export type ReadjustmentWindow = (typeof READJUSTMENT_WINDOWS)[number];

/** The columns the table can be sorted by. */
export const READJUSTMENT_SORTS = [
  "source",
  "collected",
  "filtered",
  "missed",
  "shared",
  "discarded",
  "retained",
  "expired",
  "rate",
  "score",
  "impact",
] as const;
export type ReadjustmentSort = (typeof READJUSTMENT_SORTS)[number];
export type SortDirection = "asc" | "desc";

/** A source stands out when it gave at least this many entries... */
export const LOW_YIELD_MIN_COLLECTED = 10;
/** ...and members kept less than this share of what they sorted. */
export const LOW_YIELD_MAX_RATE = 0.1;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One source of the table. */
export type ReadjustmentRow = {
  id: string;
  /** The stored name; the source of the items added by hand is shown under a name of the interface. */
  name: string;
  manual: boolean;
  lang: Source["lang"];
  category: Source["category"];
  method: Source["method"];
  /** The member who follows it; empty for the source of the items added by hand. */
  owner: string;
  /** When the source left the pack files; null while it is in them. */
  removedAt: Date | null;
  /**
   * Entries the collector took from the source in the window: new, set aside, and duplicates (links another
   * source of the pack had already given, counted once per link). A link the source gives again is not counted.
   */
  collected: number;
  /** Entries the pack's terms set aside in the window. */
  filtered: number;
  /** Items a member rescued in the window from the weekly sample of those set aside: the misses found of the filter. */
  missed: number;
  /**
   * Links of the window that the source brought and that another source of the pack brought too, whichever came
   * first. Close to the collected count, the source adds little of its own.
   */
  shared: number;
  /** Items discarded by a member in the window. */
  discarded: number;
  /** Why those were discarded, when the member said so. */
  reasons: ReasonCounts;
  /** Items kept by a member in the window. */
  retained: number;
  /** Items that left the inbox in the window because nobody sorted them. No decision: they stay out of the rate. */
  expired: number;
  /** retained / (retained + discarded); null when nothing was decided in the window. */
  rate: number | null;
  lowYield: boolean;
} & SheetGrades;

export type ReadjustmentView = { pack?: string; window?: ReadjustmentWindow; sort?: ReadjustmentSort; dir?: SortDirection };

/** A window from the query string; anything but a known one is 30 days. */
export function parseWindow(value: unknown): ReadjustmentWindow {
  return READJUSTMENT_WINDOWS.find((days) => String(days) === value) ?? 30;
}

/** A sort column from the query string; the rate by default, so the low-yield sources come first. */
export function parseSort(value: unknown): ReadjustmentSort {
  return READJUSTMENT_SORTS.find((sort) => sort === value) ?? "rate";
}

/** A direction from the query string, or the natural one of the column when it is missing or unknown. */
export function parseDirection(value: unknown, sort: ReadjustmentSort): SortDirection {
  return value === "asc" || value === "desc" ? value : defaultDirection(sort);
}

/**
 * The direction a column opens in: names from A to Z, the rate and the grades of the sheets from the lowest, which is
 * what the table is for; the counts from the largest.
 */
export function defaultDirection(sort: ReadjustmentSort): SortDirection {
  return ["source", "rate", "score", "impact"].includes(sort) ? "asc" : "desc";
}

/**
 * The first moment of a window of `days` days ending today: midnight UTC, `days - 1` days before today. The
 * daily statistics are kept per UTC day, so the decisions are counted from the same instant.
 */
export function windowStart(days: number, now: Date): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today - (days - 1) * DAY_MS);
}

/** What the tables cover: the last days until now, as on the page, or whole days in Paris, as in the report export. */
export type ReadjustmentSpan = { days: ReadjustmentWindow; now: Date } | DayPeriod;

/** The instants a span covers for the decisions, and its days for the daily statistics; no end when it ends now. */
export function spanBounds(span: ReadjustmentSpan): { since: Date; until?: Date; firstDay: string; lastDay?: string } {
  if ("from" in span) {
    return { ...periodBounds(span), firstDay: span.from, lastDay: span.to };
  }
  const since = windowStart(span.days, span.now);
  return { since, firstDay: since.toISOString().slice(0, 10) };
}

/** The highlight rule: enough entries to judge, and a rate below the threshold. Nothing decided is not low. */
export function isLowYield(row: Pick<ReadjustmentRow, "collected" | "rate">): boolean {
  return row.collected >= LOW_YIELD_MIN_COLLECTED && row.rate !== null && row.rate < LOW_YIELD_MAX_RATE;
}

/**
 * Every source of a pack, removed ones and the source of the items added by hand included, with its counts
 * over the span. The collected and set-aside counts come from the daily statistics, which the
 * collector writes at each run and the form "Add a link" at each link added; the decisions come from the items,
 * by the date they were made, the grades from the sheets of the items kept, by the same date, and the misses of the
 * filter from its weekly samples, by the date of the rescue.
 */
export async function listReadjustment(
  db: Db,
  packId: string,
  span: ReadjustmentSpan,
): Promise<ReadjustmentRow[]> {
  const { since, until, firstDay, lastDay } = spanBounds(span);
  const [rows, stats, decisions, shared, reasons, misses, grades] = await Promise.all([
    db
      .select({
        id: sources.id,
        name: sources.name,
        type: sources.type,
        lang: sources.lang,
        category: sources.category,
        method: sources.method,
        owner: sources.owner,
        removedAt: sources.removedAt,
      })
      .from(sources)
      .where(eq(sources.packId, packId))
      .orderBy(asc(sources.name), asc(sources.id)),
    db
      .select({
        sourceId: sourceStats.sourceId,
        collected: sql<number>`sum(${sourceStats.newCount} + ${sourceStats.filteredCount} + ${sourceStats.duplicateCount})::int`,
        filtered: sql<number>`sum(${sourceStats.filteredCount})::int`,
      })
      .from(sourceStats)
      .innerJoin(sources, eq(sourceStats.sourceId, sources.id))
      .where(and(eq(sources.packId, packId), gte(sourceStats.day, firstDay), lastDay ? lte(sourceStats.day, lastDay) : undefined))
      .groupBy(sourceStats.sourceId),
    countDecisionsBySource(db, packId, { since, until }),
    countSharedBySource(db, packId, since, until),
    countReasonsBySource(db, packId, since, until),
    countMissesBySource(db, packId, since, until),
    gradeSheetsBySource(db, packId, since, until),
  ]);

  const statsById = new Map(stats.map((row) => [row.sourceId, row]));
  return rows.map(({ type, ...source }) => {
    const { collected = 0, filtered = 0 } = statsById.get(source.id) ?? {};
    const { retained = 0, discarded = 0, expired = 0 } = decisions.get(source.id) ?? {};
    const counts = {
      collected,
      filtered,
      missed: misses.get(source.id) ?? 0,
      shared: shared.get(source.id) ?? 0,
      discarded,
      reasons: reasons.get(source.id) ?? noReasons(),
      retained,
      expired,
      rate: retentionRate({ retained, discarded }),
      ...(grades.get(source.id) ?? NO_GRADES),
    };
    return { ...source, manual: type === "manual", ...counts, lowYield: isLowYield(counts) };
  });
}

/**
 * Per source, the items collected since `since` (and before `until`) that more than one source of the pack brought:
 * the item's own source and each of the others listed in `also_seen_in` count it once.
 */
async function countSharedBySource(db: Db, packId: string, since: Date, until?: Date): Promise<Map<string, number>> {
  const sourceId = sql<string>`seen.source_id`;
  const rows = await db
    .select({ sourceId, count: sql<number>`count(distinct ${items.id})::int` })
    .from(items)
    .innerJoin(
      sql`lateral unnest(array_prepend(${items.sourceId}, ${items.alsoSeenIn})) as seen(source_id)`,
      sql`true`,
    )
    .where(
      and(
        eq(items.packId, packId),
        gte(items.collectedAt, since),
        until && lt(items.collectedAt, until),
        sql`cardinality(${items.alsoSeenIn}) > 0`,
      ),
    )
    .groupBy(sourceId);
  return new Map(rows.map((row) => [row.sourceId, row.count]));
}

/**
 * The rows in the order asked for. A source with nothing decided has no rate, and one with no sheet has no grade: it
 * always comes after the ones that have one. Ties put the grades that stand on more sheets first, then the larger
 * sources, then the names in order, so the order is stable.
 */
export function sortReadjustment(
  rows: readonly ReadjustmentRow[],
  sort: ReadjustmentSort,
  dir: SortDirection,
  nameOf: (row: ReadjustmentRow) => string = (row) => row.name,
): ReadjustmentRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const byName = (a: ReadjustmentRow, b: ReadjustmentRow) =>
    nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id);
  if (sort === "source") {
    return [...rows].sort((a, b) => sign * byName(a, b));
  }
  const valueOf = (row: ReadjustmentRow) => (sort === "impact" ? row.highImpactRate : row[sort]);
  const graded = sort === "score" || sort === "impact";
  return [...rows].sort((a, b) => {
    const [first, second] = [valueOf(a), valueOf(b)];
    if (first !== second) {
      return first === null ? 1 : second === null ? -1 : sign * (first - second);
    }
    return (graded ? b.sheets - a.sheets : 0) || b.collected - a.collected || byName(a, b);
  });
}

/** Path of the readjustment table; the query string only carries what differs from the default. */
export function readjustmentPath(locale: string, view: ReadjustmentView = {}): string {
  return `/${locale}/app/sources/readjustment${readjustmentQuery(view)}`;
}

/** Path of the CSV export of a view of the table. */
export function readjustmentCsvPath(locale: string, view: ReadjustmentView & { pack: string }): string {
  return `/${locale}/app/sources/readjustment/csv${readjustmentQuery(view)}`;
}

function readjustmentQuery(view: ReadjustmentView): string {
  const query = new URLSearchParams();
  const sort = view.sort ?? "rate";
  if (view.pack) {
    query.set("pack", view.pack);
  }
  if (view.window && view.window !== 30) {
    query.set("window", String(view.window));
  }
  if (sort !== "rate") {
    query.set("sort", sort);
  }
  if (view.dir && view.dir !== defaultDirection(sort)) {
    query.set("dir", view.dir);
  }
  return query.size > 0 ? `?${query}` : "";
}
