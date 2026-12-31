import { and, asc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { expiresWithin } from "@/collect/tidy";
import type { Db } from "@/db/client";
import { digests, items, itemSheets, packs, sources } from "@/db/schema";
import { listEvidenceIssues } from "@/decision/queries";
import { addDays, currentWeek, weekBounds } from "@/digests/week";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { todayIn } from "@/public/calendar";
import { countToReview } from "@/reviews/queries";
import { listSourceRecords, sourceState } from "@/sources/health";
import { getLastCollectionAt, isCollectionLate } from "@/sources/last-collection";
import type { DayCount } from "@/stats/queries";
import { DIGEST_DUE_FROM_WEEKDAY, EXPIRY_NOTICE_DAYS, nextReadjustment, SORT_LATE_AFTER_DAYS, type TodayTask, weekdayOf } from "./tasks";

const DAY_MS = 24 * 60 * 60 * 1000;

export type TodayHealth = {
  lastCollectionAt: Date | null;
  late: boolean;
  failingSources: number;
  /** What the decisions of the packs cite and their public page has to hide. */
  hiddenEvidence: number;
  kept: number;
  publishedDigests: number;
};

export type Today = { packIds: string[]; tasks: TodayTask[]; rhythm: DayCount[]; health: TodayHealth };

/**
 * The packs of a member: those still followed where they own a source still read (the `owner` of the source
 * against their GitHub handle, ignoring case), or every pack still followed when they own none.
 */
export async function memberPackIds(db: Db, handle: string): Promise<string[]> {
  const rows = await db
    .select({ id: packs.id, owned: sql<number>`count(${sources.id})::int` })
    .from(packs)
    .leftJoin(
      sources,
      and(eq(sources.packId, packs.id), isNull(sources.removedAt), sql`lower(${sources.owner}) = lower(${handle})`),
    )
    .where(isNull(packs.archivedAt))
    .groupBy(packs.id)
    .orderBy(asc(packs.id));
  const owned = rows.filter((row) => row.owned > 0);
  return (owned.length > 0 ? owned : rows).map((row) => row.id);
}

/** How many new items wait in the member's packs: the count beside the "Today" link, one query after the packs. */
export async function countToSort(db: Db, handle: string): Promise<number> {
  const packIds = await memberPackIds(db, handle);
  if (packIds.length === 0) {
    return 0;
  }
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(items)
    .where(and(eq(items.state, "new"), inArray(items.packId, packIds)));
  return row?.count ?? 0;
}

const countBy = (rows: Array<{ packId: string; count: number }>) => new Map(rows.map((row) => [row.packId, row.count]));

/**
 * What a member has to do today, in the order of the page: per pack, sorting, cross-checking, the digest of the
 * week and the readjustment, with one review task for all packs, and one task for all the sources to look at when
 * there are any. Also how much they sorted each day of the week, and the state of the watch over their packs.
 */
export async function getToday(db: Db, member: { id: string; handle: string }, now: Date): Promise<Today> {
  const packIds = await memberPackIds(db, member.handle);
  const today = todayIn(now);
  const week = currentWeek(now);
  const { start, end } = weekBounds(week);
  const lateBefore = new Date(now.getTime() - SORT_LATE_AFTER_DAYS * DAY_MS);
  const inPacks = packIds.length > 0 ? inArray(items.packId, packIds) : sql`false`;

  const [sortRows, crossRows, published, configs, toReview, rhythmRows, sourceRecords] = await Promise.all([
    db
      .select({
        packId: items.packId,
        count: sql<number>`count(*)::int`,
        late: sql<number>`count(*) filter (where ${items.collectedAt} < ${lateBefore})::int`,
        expiring: sql<number>`count(*) filter (where ${expiresWithin(now, EXPIRY_NOTICE_DAYS)})::int`,
      })
      .from(items)
      .where(and(eq(items.state, "new"), inPacks))
      .groupBy(items.packId),
    db
      .select({ packId: items.packId, count: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .where(and(eq(items.state, "retained"), eq(itemSheets.crossChecked, false), inPacks))
      .groupBy(items.packId),
    packIds.length === 0
      ? Promise.resolve([])
      : db
          .selectDistinct({ packId: digests.packId })
          .from(digests)
          .where(and(eq(digests.week, week), eq(digests.state, "published"), inArray(digests.packId, packIds))),
    packIds.length === 0
      ? Promise.resolve([])
      : db.select({ id: packs.id, config: packs.config }).from(packs).where(inArray(packs.id, packIds)),
    countToReview(db, member.id),
    db
      .select({
        day: sql<string>`to_char(${items.decidedAt} at time zone ${sql.raw(`'${DISPLAY_TIME_ZONE}'`)}, 'YYYY-MM-DD')`,
        count: sql<number>`count(*)::int`,
      })
      .from(items)
      .where(and(eq(items.decidedBy, member.id), gte(items.decidedAt, start), lt(items.decidedAt, end)))
      .groupBy(sql`1`),
    listSourceRecords(db, packIds),
  ]);
  const watched = sourceRecords.filter((source) => source.removedAt === null && source.type !== "manual");
  // A source whose site asked to wait is not failing, unless it was not read for days.
  const failingSources = watched.filter((source) => source.lastStatus === "error" || sourceState(source, now).kind === "down").length;
  const health = await getHealth(db, packIds, failingSources, now);
  const evidenceIssues = await listEvidenceIssues(db, configs);

  const sorting = new Map(sortRows.map((row) => [row.packId, row]));
  const crossChecks = countBy(crossRows);
  const withDigest = new Set(published.map((row) => row.packId));
  const readjusted = new Map(configs.map((row) => [row.id, row.config.readjusted]));
  const digestWhen = weekdayOf(today) >= DIGEST_DUE_FROM_WEEKDAY ? "today" : "week";

  const tasks: TodayTask[] = [];
  for (const packId of packIds) {
    const sort = sorting.get(packId);
    const count = sort?.count ?? 0;
    const { late = 0, expiring = 0 } = sort ?? {};
    tasks.push({ kind: "sort", packId, count, late, expiring, when: "today", done: count === 0 });
  }
  for (const packId of packIds) {
    const count = crossChecks.get(packId) ?? 0;
    tasks.push({ kind: "crossCheck", packId, count, when: "today", done: count === 0 });
  }
  tasks.push({ kind: "review", count: toReview, when: "today", done: toReview === 0 });
  for (const packId of packIds) {
    const done = withDigest.has(packId);
    tasks.push({ kind: "digest", packId, count: done ? 0 : 1, when: digestWhen, done });
  }
  // One task however many they are. Repairing or replacing a source is rarely a matter of the day, and can take
  // several: among the tasks of the day, it would keep them from ever being all done.
  const states = watched.map((source) => ({ showcase: source.showcase, kind: sourceState(source, now).kind }));
  const down = states.filter((source) => source.kind === "down").length;
  const silent = states.filter((source) => source.kind === "silent" && source.showcase).length;
  if (down + silent > 0) {
    tasks.push({ kind: "sources", count: down + silent, down, silent, when: "week", done: false });
  }
  for (const packId of packIds) {
    const next = nextReadjustment(readjusted.get(packId), today);
    if (next.due !== null) {
      tasks.push({
        kind: "readjust",
        packId,
        due: next.due,
        count: next.overdue ? 1 : 0,
        when: next.overdue ? "today" : "later",
        done: !next.overdue,
      });
    }
  }

  const perDay = new Map(rhythmRows.map((row) => [row.day, row.count]));
  const rhythm = Array.from({ length: 7 }, (_, index) => {
    const day = addDays(week, index);
    return { day, count: perDay.get(day) ?? 0 };
  });

  const hiddenEvidence = evidenceIssues.reduce((total, pack) => total + pack.issues.length, 0);
  return { packIds, tasks, rhythm, health: { ...health, hiddenEvidence } };
}

async function getHealth(db: Db, packIds: string[], failingSources: number, now: Date): Promise<Omit<TodayHealth, "hiddenEvidence">> {
  const lastCollectionAt = await getLastCollectionAt(db);
  if (packIds.length === 0) {
    return { lastCollectionAt, late: isCollectionLate(lastCollectionAt, now), failingSources, kept: 0, publishedDigests: 0 };
  }
  const [[kept], [published]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(items)
      .where(and(inArray(items.packId, packIds), eq(items.state, "retained"))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(digests)
      .where(and(inArray(digests.packId, packIds), eq(digests.state, "published"))),
  ]);
  return {
    lastCollectionAt,
    late: isCollectionLate(lastCollectionAt, now),
    failingSources,
    kept: kept?.count ?? 0,
    publishedDigests: published?.count ?? 0,
  };
}
