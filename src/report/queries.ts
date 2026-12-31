import { and, asc, eq, gte, lt } from "drizzle-orm";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { type Impact, items, itemSheets, type SheetLang, sources } from "@/db/schema";
import { type PackSummary, sourceName } from "@/inbox/queries";
import { todayIn } from "@/public/calendar";
import type { SourceLang } from "@/retained/params";
import { sourceLang } from "@/retained/queries";
import { sheetScore } from "@/sheets/fields";
import { listReadjustment, type ReadjustmentRow, sortReadjustment } from "@/sources/readjustment";
import { getReadjustmentLog, type ReadjustmentLogEntry } from "@/sources/readjustment-log";
import { listTermReadjustment, type TermReadjustment } from "@/sources/terms";
import { type DayPeriod, periodBounds, readPeriod } from "@/stats/period";
import { getPeriodStats, listFirstCollected } from "@/stats/queries";

/*
 * What the export for the report holds: the figures of a pack over a period, counted by the functions of the pages, and
 * the items kept with their sheets. Read from the database at each request. The excerpt is not even selected, nor any
 * e-mail address: a member is a name.
 */

/** A kept item with its sheet, as the report cites it. */
export type KeptItem = {
  id: number;
  title: string;
  url: string;
  sourceName: string;
  sourceLang: SourceLang;
  /** The date of publication, or of the collection when the feed gave none. */
  date: Date;
  decidedAt: Date | null;
  axis: string;
  impact: Impact;
  impactNote: string;
  /** Number of criteria met, out of 6. */
  score: number;
  summary: string;
  /** The language the sheet is written in. */
  summaryLang: SheetLang;
  tags: string[];
  /** The member who wrote the sheet; null when their account was deleted. */
  authorName: string | null;
};

export type Report = {
  pack: PackSummary;
  period: DayPeriod;
  now: Date;
  stats: Awaited<ReturnType<typeof getPeriodStats>>;
  /** The sources that kept the most first. */
  sources: ReadjustmentRow[];
  terms: TermReadjustment;
  /** By axis in the order of the pack, then in the order they were kept. */
  kept: KeptItem[];
  /** The newest first. */
  log: ReadjustmentLogEntry[];
};

/** Every item kept in the period, by the date of the decision, in the order they were kept. */
async function listKept(db: Db, packId: string, period: DayPeriod): Promise<KeptItem[]> {
  const { since, until } = periodBounds(period);
  const rows = await db
    .select({
      id: items.id,
      title: items.title,
      url: items.url,
      sourceName: sourceName(),
      sourceLang: sourceLang(),
      publishedAt: items.publishedAt,
      collectedAt: items.collectedAt,
      decidedAt: items.decidedAt,
      axis: itemSheets.axis,
      impact: itemSheets.impact,
      impactNote: itemSheets.impactNote,
      criteria: {
        authorIdentity: itemSheets.authorIdentity,
        intention: itemSheets.intention,
        freshness: itemSheets.freshness,
        evidence: itemSheets.evidence,
        crossChecked: itemSheets.crossChecked,
        relevance: itemSheets.relevance,
      },
      summary: itemSheets.summary,
      summaryLang: itemSheets.summaryLang,
      tags: itemSheets.tags,
      authorName: user.name,
    })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .innerJoin(sources, eq(items.sourceId, sources.id))
    .leftJoin(user, eq(itemSheets.authorId, user.id))
    .where(
      and(eq(items.packId, packId), eq(items.state, "retained"), gte(items.decidedAt, since), lt(items.decidedAt, until)),
    )
    .orderBy(asc(items.decidedAt), asc(items.id));
  return rows.map(({ publishedAt, collectedAt, criteria, ...row }) => ({
    ...row,
    date: publishedAt ?? collectedAt,
    score: sheetScore(criteria),
  }));
}

/** Whether a source has its place in the report: not one that left before the period, nor an unused "Added by hand". */
function belongs(row: ReadjustmentRow, period: DayPeriod): boolean {
  const gone = row.removedAt !== null && todayIn(row.removedAt) < period.from;
  return !(gone || row.manual) || row.collected + row.shared + row.retained + row.discarded + row.expired > 0;
}

/** Everything the export holds for a pack and a period. */
export async function loadReport(
  db: Db,
  pack: PackSummary,
  { period, now }: { period: DayPeriod; now: Date },
): Promise<Report> {
  const [stats, sourceRows, terms, kept, log] = await Promise.all([
    getPeriodStats(db, { pack, period, now }),
    listReadjustment(db, pack.id, period),
    listTermReadjustment(db, pack, period),
    listKept(db, pack.id, period),
    // A pack listed in the private area is not archived.
    getReadjustmentLog(db, { ...pack, archivedAt: null }),
  ]);
  const order = new Map(pack.config.axes.map((axis, index) => [axis.id, index]));
  const rank = (item: KeptItem) => order.get(item.axis) ?? order.size;
  return {
    pack,
    period,
    now,
    stats,
    sources: sortReadjustment(
      sourceRows.filter((row) => belongs(row, period)),
      "retained",
      "desc",
    ),
    terms,
    // An axis that left the pack comes last; the sort is stable, so the order of the decisions stays.
    kept: kept.sort((a, b) => rank(a) - rank(b) || a.axis.localeCompare(b.axis)),
    log: log.filter((entry) => entry.day >= period.from && entry.day <= period.to),
  };
}

/** The period asked for, by default from the day of the first collection of the pack to today. */
export async function readReportPeriod(
  db: Db,
  packId: string,
  asked: { from?: string; to?: string },
  now: Date,
): Promise<ReturnType<typeof readPeriod> & { start: string }> {
  const first = (await listFirstCollected(db, [packId])).get(packId);
  const today = todayIn(now);
  const start = first ? todayIn(first) : today;
  return { ...readPeriod(asked, { start, today }), start };
}
