import { and, asc, eq, gte, isNull, min, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { collectRuns, items, packs, sources } from "@/db/schema";
import { addDays, startOfDay } from "@/digests/week";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import type { PackConfig } from "@/packs/schema";
import { todayIn } from "@/public/calendar";
import { sourceLang } from "@/retained/queries";
import { getLastCollectionAt } from "@/sources/last-collection";
import { packVocabulary, RISING_MIN_DAYS, type RisingTerm, risingTerms } from "./rising";

/*
 * The figures behind the charts of the public pages, computed from the items at each request. A window of `days`
 * days ends today in Paris and starts at midnight, Paris time, `days - 1` days before. The longest window is 90
 * days: the collector deletes the items the filter set aside after 90 days, so a longer funnel would be wrong.
 */

/** Below this many days of data, a page shows "not enough data yet" instead of a chart. */
export const MIN_DAYS_OF_DATA = 7;

export type StatsWindow = 7 | 30 | 90;

/** A day in Paris, `YYYY-MM-DD`, with a count. */
export type DayCount = { day: string; count: number };

/** From the collection to the selection: all items, those past the filter, those a member judged, those kept. */
export type Funnel = { collected: number; passed: number; sorted: number; kept: number };

export type LangSplit = { collected: { fr: number; en: number }; kept: { fr: number; en: number } };

export type PackStats = {
  daily: DayCount[];
  byAxis: { axis: string; count: number }[];
  funnel: Funnel;
  langs: LangSplit;
  /** Days from the first item of the pack to today, both included, at most the window; 0 without items. */
  daysOfData: number;
  rising: RisingTerm[];
  /**
   * Whether the pack has `RISING_MIN_DAYS` days of items. Before that the week before is empty or partial, every
   * word would "rise", so `rising` stays empty and the charts say there is not enough data yet.
   */
  risingReady: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Paris day an item was collected on. */
const collectedDay = sql<string>`to_char(${items.collectedAt} at time zone ${sql.raw(`'${DISPLAY_TIME_ZONE}'`)}, 'YYYY-MM-DD')`;

const count = (where: ReturnType<typeof sql>) => sql<number>`count(*) filter (where ${where})::int`;

/**
 * The charts of one pack over the last `days` days. Rising terms always read the last 14 days, whatever the
 * window; a caller that does not show them passes `rising: false` and the titles are not loaded.
 */
export async function getPackStats(
  db: Db,
  packId: string,
  now: Date,
  days: StatsWindow,
  opts: { rising?: boolean } = {},
): Promise<PackStats> {
  const withRising = opts.rising ?? true;
  const today = todayIn(now);
  const firstDay = addDays(today, -(days - 1));
  const since = startOfDay(firstDay);
  const inWindow = and(eq(items.packId, packId), gte(items.collectedAt, since));
  const passed = sql`${items.state} <> 'filtered'`;

  const [[pack], perDay, [totals], [first], recent] = await Promise.all([
    db.select({ config: packs.config }).from(packs).where(eq(packs.id, packId)),
    db
      .select({ day: collectedDay, count: sql<number>`count(*)::int` })
      .from(items)
      .where(and(inWindow, passed))
      .groupBy(collectedDay),
    db
      .select({
        collected: sql<number>`count(*)::int`,
        passed: count(passed),
        sorted: count(sql`${items.state} in ('retained', 'discarded')`),
        kept: count(sql`${items.state} = 'retained'`),
        collectedFr: count(sql`${sourceLang()} = 'fr'`),
        collectedEn: count(sql`${sourceLang()} = 'en'`),
        keptFr: count(sql`${items.state} = 'retained' and ${sourceLang()} = 'fr'`),
        keptEn: count(sql`${items.state} = 'retained' and ${sourceLang()} = 'en'`),
      })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(inWindow),
    db.select({ at: min(items.collectedAt) }).from(items).where(eq(items.packId, packId)),
    withRising
      ? db
          .select({ title: items.title, collectedAt: items.collectedAt, axes: items.axes })
          .from(items)
          .where(and(eq(items.packId, packId), passed, gte(items.collectedAt, new Date(now.getTime() - 14 * DAY_MS))))
          .orderBy(asc(items.id))
      : Promise.resolve([]),
  ]);

  const counts = new Map(perDay.map((row) => [row.day, row.count]));
  const daily = Array.from({ length: days }, (_, index) => {
    const day = addDays(firstDay, index);
    return { day, count: counts.get(day) ?? 0 };
  });

  const config: PackConfig | undefined = pack?.config;
  const axisRows = await countAxes(db, packId, since);
  const byAxis = (config?.axes ?? []).map((axis) => ({ axis: axis.id, count: axisRows.get(axis.id) ?? 0 }));

  let span = 0;
  if (first?.at) {
    const firstSeen = todayIn(first.at);
    span = Math.max(Math.round((Date.parse(today) - Date.parse(firstSeen)) / DAY_MS) + 1, 0);
  }
  const daysOfData = Math.min(span, days);
  const risingReady = span >= RISING_MIN_DAYS;

  return {
    daily,
    byAxis,
    funnel: {
      collected: totals?.collected ?? 0,
      passed: totals?.passed ?? 0,
      sorted: totals?.sorted ?? 0,
      kept: totals?.kept ?? 0,
    },
    langs: {
      collected: { fr: totals?.collectedFr ?? 0, en: totals?.collectedEn ?? 0 },
      kept: { fr: totals?.keptFr ?? 0, en: totals?.keptEn ?? 0 },
    },
    daysOfData,
    rising: config && risingReady && withRising ? risingTerms(recent, packVocabulary(config), now) : [],
    risingReady,
  };
}

/** How many items past the filter, collected since `since`, touch each axis. */
async function countAxes(db: Db, packId: string, since: Date): Promise<Map<string, number>> {
  const axis = sql<string>`unnest(${items.axes})`;
  const rows = await db
    .select({ axis, count: sql<number>`count(*)::int` })
    .from(items)
    .where(and(eq(items.packId, packId), gte(items.collectedAt, since), sql`${items.state} <> 'filtered'`))
    .groupBy(axis);
  return new Map(rows.map((row) => [row.axis, row.count]));
}

/**
 * The figures of the home page. "Collected" adds up what every collection run brought in, so it keeps growing once
 * the filtered items are purged (`FILTERED_RETENTION_DAYS`), plus the items members added by hand to a pack still
 * followed. "Passed" and "kept" count the items of the packs still followed. Also the end of the last collection.
 */
export async function getSiteTotals(
  db: Db,
): Promise<{ collected: number; passed: number; kept: number; lastCollectionAt: Date | null }> {
  const followed = and(eq(items.packId, packs.id), isNull(packs.archivedAt));
  const [[runs], [totals], lastCollectionAt] = await Promise.all([
    db
      .select({ brought: sql<number>`coalesce(sum(${collectRuns.itemsNew} + ${collectRuns.itemsFiltered}), 0)::int` })
      .from(collectRuns),
    db
      .select({
        manual: count(sql`${sources.type} = 'manual'`),
        passed: count(sql`${items.state} <> 'filtered'`),
        kept: count(sql`${items.state} = 'retained'`),
      })
      .from(items)
      .innerJoin(packs, followed)
      .innerJoin(sources, eq(items.sourceId, sources.id)),
    getLastCollectionAt(db),
  ]);
  return {
    collected: (runs?.brought ?? 0) + (totals?.manual ?? 0),
    passed: totals?.passed ?? 0,
    kept: totals?.kept ?? 0,
    lastCollectionAt,
  };
}
