import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { FILTERED_RETENTION_DAYS } from "@/collect/tidy";
import type { Db } from "@/db/client";
import { collectRuns, type Impact, items, itemSheets, packs, sources, sourceStats } from "@/db/schema";
import { addDays, startOfDay } from "@/digests/week";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import type { PackConfig } from "@/packs/schema";
import { todayIn } from "@/public/calendar";
import { sourceLang } from "@/retained/queries";
import { getLastCollectionAt } from "@/sources/last-collection";
import { type DayPeriod, periodBounds } from "./period";
import { packVocabulary, RISING_MIN_DAYS, RISING_WEEKS, type RisingTerm, risingTerms } from "./rising";

/*
 * The figures behind the charts of the public pages, computed from the items. A window of `days` days ends
 * today in Paris and starts at midnight, Paris time, `days - 1` days before: nothing here depends on the hour, so
 * the public pages keep the figures in the cache under the day. The longest window is 90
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

/** The kept items of an axis, by the impact their sheet gives them. */
export type AxisImpact = { axis: string } & Record<Impact, number>;

/** The tags of the kept items: the most frequent ones, and how many different ones there are. */
export type TagCounts = { top: { tag: string; count: number }[]; total: number };

/** The most tags a chart shows. */
export const TOP_TAGS = 10;

export type PackStats = {
  daily: DayCount[];
  byAxis: { axis: string; count: number }[];
  funnel: Funnel;
  langs: LangSplit;
  /** Kept over the window, whenever they were collected: as the selection counts them, unlike the rest. */
  impact: AxisImpact[];
  /** Over the same items as `impact`. */
  tags: TagCounts;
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

/** The first day of the window of `days` days that ends with `today`. */
export function firstDayOf(days: number, today: string): string {
  return addDays(today, -(days - 1));
}

/** The Paris day an item was collected on. */
const collectedDay = sql<string>`to_char(${items.collectedAt} at time zone ${sql.raw(`'${DISPLAY_TIME_ZONE}'`)}, 'YYYY-MM-DD')`;

const count = (where: ReturnType<typeof sql>) => sql<number>`count(*) filter (where ${where})::int`;

/** The charts a page can ask for, by their key in `PackStats`. */
export type PackStatsPart = "daily" | "byAxis" | "funnel" | "langs" | "rising" | "impact" | "tags";

/** What is known of a pack whatever the charts asked for: whether it has enough data to show them. */
type PackStatsSpan = Pick<PackStats, "daysOfData" | "risingReady">;

export type PackStatsQuery<Part extends PackStatsPart> = {
  /** The pack as the caller already read it. */
  pack: { id: string; config: PackConfig };
  /** When the first item of the pack was collected (`listFirstCollected`); null without items. */
  firstCollectedAt: Date | null;
  /** The current day in Paris, `YYYY-MM-DD` (`todayIn`). */
  today: string;
  days: StatsWindow;
  parts: readonly Part[];
};

/**
 * When the first item of each pack was collected, in one statement; a pack without items is left out. A page asks
 * once, then hands the date to each `getPackStats`.
 */
export async function listFirstCollected(db: Db, packIds: string[]): Promise<Map<string, Date>> {
  // One lookup per pack at the start of its index, rather than a read of all its items.
  const first = db
    .select({ at: items.collectedAt })
    .from(items)
    .where(eq(items.packId, packs.id))
    .orderBy(asc(items.collectedAt))
    .limit(1)
    .as("first");
  const rows = await db
    .select({ packId: packs.id, at: first.at })
    .from(packs)
    .innerJoinLateral(first, sql`true`)
    .where(inArray(packs.id, packIds));
  return new Map(rows.map((row) => [row.packId, row.at]));
}

/**
 * The charts of one pack over the last `days` days, those in `parts` only: the others are neither read nor in the
 * result, so a page that forgets one does not compile. Rising terms always read the last `RISING_WEEKS`
 * weeks, whatever the window, and only once the pack is old enough to compare two of them.
 */
export async function getPackStats<Part extends PackStatsPart>(
  db: Db,
  { pack, firstCollectedAt, today, days, parts }: PackStatsQuery<Part>,
): Promise<PackStatsSpan & Pick<PackStats, Part>> {
  const asked = new Set<PackStatsPart>(parts);
  const firstDay = firstDayOf(days, today);
  const since = startOfDay(firstDay);

  let span = 0;
  if (firstCollectedAt) {
    span = Math.max(Math.round((Date.parse(today) - Date.parse(todayIn(firstCollectedAt))) / DAY_MS) + 1, 0);
  }
  const risingReady = span >= RISING_MIN_DAYS;

  const [daily, axes, totals, rising, impact, tags] = await Promise.all([
    asked.has("daily") ? countDays(db, pack.id, since) : null,
    asked.has("byAxis") ? countAxes(db, pack.id, since) : null,
    asked.has("funnel") || asked.has("langs") ? countTotals(db, pack.id, since) : null,
    asked.has("rising") && risingReady && firstCollectedAt ? listRising(db, pack, today, todayIn(firstCollectedAt)) : [],
    asked.has("impact") ? countImpacts(db, pack, since) : null,
    asked.has("tags") ? countTags(db, pack.id, since) : null,
  ]);

  const computed: Partial<PackStats> = {
    ...(daily && {
      daily: Array.from({ length: days }, (_, index) => {
        const day = addDays(firstDay, index);
        return { day, count: daily.get(day) ?? 0 };
      }),
    }),
    ...(axes && { byAxis: pack.config.axes.map((axis) => ({ axis: axis.id, count: axes.get(axis.id) ?? 0 })) }),
    ...(asked.has("funnel") && totals && { funnel: totals.funnel }),
    ...(asked.has("langs") && totals && { langs: totals.langs }),
    ...(asked.has("rising") && { rising }),
    ...(impact && { impact }),
    ...(tags && { tags }),
  };
  // Each part asked for was set above; the compiler cannot follow it from `parts`.
  return { daysOfData: Math.min(span, days), risingReady, ...computed } as PackStatsSpan & Pick<PackStats, Part>;
}

/**
 * The funnel and the axes of a pack over a period, counted as `getPackStats` counts them. A period may start before the
 * oldest item the filter set aside that is still there: what was collected then comes from the daily statistics, which
 * keep the count of the deleted ones (`purged`). These are kept per UTC day, an hour or two apart from the days in Paris.
 */
export async function getPeriodStats(
  db: Db,
  { pack, period, now }: { pack: { id: string; config: PackConfig }; period: DayPeriod; now: Date },
): Promise<Pick<PackStats, "funnel" | "byAxis"> & { purged: boolean }> {
  const { since, until } = periodBounds(period);
  const purged = since.getTime() < now.getTime() - FILTERED_RETENTION_DAYS * DAY_MS;
  const [{ funnel }, axes, brought] = await Promise.all([
    countTotals(db, pack.id, since, until),
    countAxes(db, pack.id, since, until),
    purged ? countBrought(db, pack.id, period) : 0,
  ]);
  return {
    funnel: { ...funnel, collected: Math.max(funnel.collected, brought) },
    byAxis: pack.config.axes.map((axis) => ({ axis: axis.id, count: axes.get(axis.id) ?? 0 })),
    purged,
  };
}

/** How many items the sources of a pack brought over a period, by the daily statistics; a duplicate is no new item. */
async function countBrought(db: Db, packId: string, { from, to }: DayPeriod): Promise<number> {
  const [row] = await db
    .select({ brought: sql<number>`coalesce(sum(${sourceStats.newCount} + ${sourceStats.filteredCount}), 0)::int` })
    .from(sourceStats)
    .innerJoin(sources, eq(sourceStats.sourceId, sources.id))
    .where(and(eq(sources.packId, packId), gte(sourceStats.day, from), lte(sourceStats.day, to)));
  return row?.brought ?? 0;
}

/** The items of a pack collected since `since`, and before `until` when there is one. */
const collectedSince = (packId: string, since: Date, until?: Date) =>
  and(eq(items.packId, packId), gte(items.collectedAt, since), until && lt(items.collectedAt, until));

const passed = sql`${items.state} <> 'filtered'`;

/** How many items past the filter were collected each day in Paris; a day without any is left out. */
async function countDays(db: Db, packId: string, since: Date): Promise<Map<string, number>> {
  const rows = await db
    .select({ day: collectedDay, count: sql<number>`count(*)::int` })
    .from(items)
    .where(and(collectedSince(packId, since), passed))
    .groupBy(collectedDay);
  return new Map(rows.map((row) => [row.day, row.count]));
}

/** The funnel and the language split, which one read of the items gives together. */
async function countTotals(db: Db, packId: string, since: Date, until?: Date): Promise<Pick<PackStats, "funnel" | "langs">> {
  const [totals] = await db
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
    .where(collectedSince(packId, since, until));
  return {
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
  };
}

/**
 * The rising terms of a pack with their past weeks, from the titles past the filter. Such an item is never deleted and
 * keeps its day of collection whatever a member decides, or if it expires, so a past week does not fade. Its counts
 * can still move a little: an item rescued from the filter joins the week it was collected in, one that new terms set
 * aside (`packs:refilter`) leaves it, and an expired one that a member adds again by hand moves to the current week.
 */
async function listRising(
  db: Db,
  pack: { id: string; config: PackConfig },
  today: string,
  firstDay: string,
): Promise<RisingTerm[]> {
  const titles = await db
    .select({ title: items.title, collectedAt: items.collectedAt })
    .from(items)
    .where(and(collectedSince(pack.id, startOfDay(firstDayOf(7 * RISING_WEEKS, today))), passed));
  return risingTerms(titles, packVocabulary(pack.config), { today, firstDay });
}

/** How many items past the filter, collected since `since` (and before `until`), touch each axis. */
async function countAxes(db: Db, packId: string, since: Date, until?: Date): Promise<Map<string, number>> {
  const axis = sql<string>`unnest(${items.axes})`;
  const rows = await db
    .select({ axis, count: sql<number>`count(*)::int` })
    .from(items)
    .where(and(collectedSince(packId, since, until), passed))
    .groupBy(axis);
  return new Map(rows.map((row) => [row.axis, row.count]));
}

/**
 * The items of a pack kept since `since`, for a query that joins their sheets. The same rule as the selection over a
 * period (`listPublicItems`), so that a bar has as many items as the page it opens: the state, since an item put back
 * in the inbox keeps its sheet, and the date of the decision.
 */
const keptSince = (packId: string, since: Date) =>
  and(eq(items.packId, packId), eq(items.state, "retained"), gte(items.decidedAt, since));

/**
 * The kept items of each axis by impact, in the pack's order. An axis the pack no longer has comes last if a sheet
 * still names it, so that no kept item is left out.
 */
async function countImpacts(db: Db, pack: { id: string; config: PackConfig }, since: Date): Promise<AxisImpact[]> {
  const rows = await db
    .select({ axis: itemSheets.axis, impact: itemSheets.impact, count: sql<number>`count(*)::int` })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(keptSince(pack.id, since))
    .groupBy(itemSheets.axis, itemSheets.impact)
    .orderBy(asc(itemSheets.axis));
  const axes = new Map(
    [...pack.config.axes.map((axis) => axis.id), ...rows.map((row) => row.axis)].map((axis): [string, AxisImpact] => [
      axis,
      { axis, high: 0, medium: 0, low: 0 },
    ]),
  );
  for (const { axis, impact, count } of rows) axes.get(axis)![impact] = count;
  return [...axes.values()];
}

/** The most frequent tags of the kept items, those used as often in alphabetical order. */
async function countTags(db: Db, packId: string, since: Date): Promise<TagCounts> {
  const used = db
    .select({ itemId: items.id, tag: sql<string>`unnest(${itemSheets.tags})`.as("tag") })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(keptSince(packId, since))
    .as("used");
  const uses = sql<number>`count(distinct ${used.itemId})::int`;
  const rows = await db
    .select({ tag: used.tag, count: uses, total: sql<number>`(count(*) over ())::int` })
    .from(used)
    .groupBy(used.tag)
    .orderBy(desc(uses), sql`${used.tag} collate "C"`)
    .limit(TOP_TAGS);
  return { top: rows.map(({ tag, count }) => ({ tag, count })), total: rows[0]?.total ?? 0 };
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
