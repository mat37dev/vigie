import { and, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  collectRuns,
  items,
  sourceStats,
  sources as sourcesTable,
  type NewItem,
  type Source,
} from "@/db/schema";
import type { Pack, SourceConfig } from "@/packs/schema";
import type { Connector, RawEntry } from "./connectors";
import { matchItem } from "./filter";
import { canonicalUrl, urlHash } from "./normalize";

export const MAX_AGE_DAYS = 14;
export const FILTERED_RETENTION_DAYS = 90;
export const SOURCE_CONCURRENCY = 4;

export const DAY_MS = 24 * 60 * 60 * 1000;
const ERROR_MAX = 300;

export type SourceReport = {
  id: string;
  status: "ok" | "error";
  error?: string;
  fetched: number;
  inserted: number;
  filtered: number;
  duplicates: number;
  tooOld: number;
  /** Entries lost because they cannot be used: left out by the connector, or with a link that is no http(s) address. */
  dropped: number;
};

export type CollectReport = { startedAt: Date; finishedAt: Date; sources: SourceReport[] };

export type CollectDeps = {
  connectors: Record<string, Connector>;
  fetch: typeof fetch;
  now: () => Date;
};

type Job = { pack: Pack; config: SourceConfig; row: Source };

// A database driver's wrapper message repeats the whole statement and its bound parameters.
const QUERY_WRAPPER = /^Failed query:|params:/;

/**
 * One-line, bounded description of a failure. The root cause is preferred: a database driver wraps its
 * error in a message that repeats the whole statement and its parameters, which must not reach the logs.
 * When such a wrapper has no usable cause, only its name is printed.
 */
export function describeError(error: unknown): string {
  let raw: string;
  if (!(error instanceof Error)) {
    raw = String(error);
  } else if (error.cause instanceof Error) {
    raw = error.cause.message || error.cause.name;
  } else if (error.cause !== undefined || QUERY_WRAPPER.test(error.message)) {
    raw = `${error.name}: details not shown`;
  } else {
    raw = error.message || error.name;
  }
  return raw.replace(/\s+/g, " ").trim().slice(0, ERROR_MAX) || "unknown error";
}

/** Run `task` over `list` with at most `limit` tasks in flight; results keep the order of `list`. */
export async function mapWithLimit<T, R>(list: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(list.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < list.length) {
      const index = next++;
      results[index] = await task(list[index]);
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: Math.min(limit, list.length) }, worker));
  for (const outcome of settled) {
    if (outcome.status === "rejected") throw outcome.reason;
  }
  return results;
}

type BuiltRows = { rows: NewItem[]; tooOld: number; duplicates: number; dropped: number };

/**
 * Turn raw entries into item rows: canonical URL, age limit, de-duplication inside the batch, filter state.
 * An entry is too old when it was published more than `MAX_AGE_DAYS` before `since`. An entry whose link is not
 * an http(s) address is dropped. The rows are sorted by `url_hash`.
 */
export function buildRows(
  entries: RawEntry[],
  context: { pack: Pack; config: SourceConfig; sourceId: string; now: Date; since: Date },
): BuiltRows {
  const { pack, config, sourceId, now, since } = context;
  const oldest = since.getTime() - MAX_AGE_DAYS * DAY_MS;
  let tooOld = 0;
  let duplicates = 0;
  let dropped = 0;
  const seen = new Set<string>();
  const rows: NewItem[] = [];
  for (const entry of entries) {
    const url = canonicalUrl(entry.url);
    if (url === null) {
      dropped += 1;
      continue;
    }
    if (entry.publishedAt !== null && entry.publishedAt.getTime() < oldest) {
      tooOld += 1;
      continue;
    }
    const hash = urlHash(url);
    if (seen.has(hash)) {
      duplicates += 1;
      continue;
    }
    seen.add(hash);
    const { passes, axes } = matchItem(entry, pack.config, config.filter);
    rows.push({
      packId: pack.config.id,
      sourceId,
      url,
      urlHash: hash,
      title: entry.title,
      excerpt: entry.excerpt,
      lang: config.lang,
      publishedAt: entry.publishedAt,
      collectedAt: now,
      state: passes ? "new" : "filtered",
      axes,
    });
  }
  // Same key order in every statement, so concurrent inserts that share URLs cannot deadlock on each other.
  rows.sort((a, b) => (a.urlHash < b.urlHash ? -1 : a.urlHash > b.urlHash ? 1 : 0));
  return { rows, tooOld, duplicates, dropped };
}

/**
 * Insert item rows of one pack. An item first stored as filtered becomes new when it is later given as
 * passing (by another source of the pack, by the same one once the pack terms changed, or by a member who
 * adds it by hand). Any other existing row is left alone, and rows that are not written are not returned:
 * they are duplicates.
 */
export async function storeItems(db: Db, rows: NewItem[]): Promise<{ id: number; state: NewItem["state"] }[]> {
  return db
    .insert(items)
    .values(rows)
    .onConflictDoUpdate({
      target: [items.packId, items.urlHash],
      set: {
        state: sql`excluded.state`,
        axes: sql`excluded.axes`,
        sourceId: sql`excluded.source_id`,
        title: sql`excluded.title`,
        excerpt: sql`excluded.excerpt`,
        lang: sql`excluded.lang`,
        publishedAt: sql`excluded.published_at`,
        collectedAt: sql`excluded.collected_at`,
        sourceLabel: sql`excluded.source_label`,
        addedBy: sql`excluded.added_by`,
      },
      setWhere: sql`${items.state} = 'filtered' and excluded.state = 'new'`,
    })
    .returning({ id: items.id, state: items.state });
}

/** Add counts to a source's statistics for the day of `now` (UTC). */
export async function addSourceStats(
  db: Db,
  sourceId: string,
  now: Date,
  counts: { newCount: number; filteredCount: number; duplicateCount: number },
): Promise<void> {
  await db
    .insert(sourceStats)
    .values({ sourceId, day: now.toISOString().slice(0, 10), ...counts })
    .onConflictDoUpdate({
      target: [sourceStats.sourceId, sourceStats.day],
      set: {
        newCount: sql`${sourceStats.newCount} + excluded.new_count`,
        filteredCount: sql`${sourceStats.filteredCount} + excluded.filtered_count`,
        duplicateCount: sql`${sourceStats.duplicateCount} + excluded.duplicate_count`,
      },
    });
}

/** Fetch one source and store the result. Throws on any failure. */
async function fetchAndStore(db: Db, job: Job, deps: CollectDeps, now: Date): Promise<SourceReport> {
  const { pack, config, row } = job;
  const connector: Connector | undefined = deps.connectors[config.type];
  if (!connector) throw new Error(`no connector for type ${config.type}`);

  // The age limit counts from the previous successful run, so that what a source published while it was
  // unreachable is still taken, and from now for a source that never succeeded. Entries skipped as too old
  // are not stored: counting from a date that only moves forward keeps a later run from taking them.
  const since = row.lastSuccessAt ?? now;
  const { entries, dropped: droppedByConnector } = await connector(config, { fetch: deps.fetch, now: deps.now });
  const built = buildRows(entries, { pack, config, sourceId: row.id, now, since });
  const { rows, tooOld } = built;
  const dropped = droppedByConnector + built.dropped;
  let duplicates = built.duplicates;

  let inserted = 0;
  let filtered = 0;
  if (rows.length > 0) {
    const stored = await storeItems(db, rows);
    inserted = stored.filter((item) => item.state === "new").length;
    filtered = stored.length - inserted;
    duplicates += rows.length - stored.length;
  }

  await addSourceStats(db, row.id, now, { newCount: inserted, filteredCount: filtered, duplicateCount: duplicates });

  await db
    .update(sourcesTable)
    .set({ lastRunAt: now, lastSuccessAt: now, lastStatus: "ok", lastError: null })
    .where(eq(sourcesTable.id, row.id));

  return { id: row.id, status: "ok", fetched: entries.length, inserted, filtered, duplicates, tooOld, dropped };
}

/** Collect one source. A failure, from the connector or the database, becomes an error report. */
async function collectSource(db: Db, job: Job, deps: CollectDeps): Promise<SourceReport> {
  const now = deps.now();
  try {
    return await fetchAndStore(db, job, deps, now);
  } catch (error) {
    const message = describeError(error);
    try {
      await db
        .update(sourcesTable)
        .set({ lastRunAt: now, lastStatus: "error", lastError: message })
        .where(eq(sourcesTable.id, job.row.id));
    } catch {
      // The report still carries the error; a failing bookkeeping write must not stop the other sources.
    }
    return {
      id: job.row.id,
      status: "error",
      error: message,
      fetched: 0,
      inserted: 0,
      filtered: 0,
      duplicates: 0,
      tooOld: 0,
      dropped: 0,
    };
  }
}

async function loadJobs(db: Db, packs: Pack[]): Promise<Job[]> {
  const wanted = packs.flatMap((pack) =>
    pack.sources.map((config) => ({ pack, config, id: `${pack.config.id}/${config.id}` })),
  );
  if (wanted.length === 0) return [];

  const rows = await db
    .select()
    .from(sourcesTable)
    .where(
      and(
        inArray(sourcesTable.id, wanted.map((source) => source.id)),
        isNull(sourcesTable.removedAt),
        // The pack schema already reserves its key; this keeps the source of the items added by hand unfetched
        // even for a pack built some other way.
        ne(sourcesTable.type, "manual"),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return wanted.flatMap(({ pack, config, id }) => {
    const row = byId.get(id);
    return row ? [{ pack, config, row }] : [];
  });
}

/**
 * Fetch every source of the given packs and store what is new. The packs must have been synced first
 * (`syncPacks`): a source without a database row is not collected.
 */
export async function runCollect(db: Db, packs: Pack[], deps: CollectDeps): Promise<CollectReport> {
  const startedAt = deps.now();
  const jobs = await loadJobs(db, packs);
  const sources = await mapWithLimit(jobs, SOURCE_CONCURRENCY, (job) => collectSource(db, job, deps));

  const finishedAt = deps.now();
  const cutoff = new Date(finishedAt.getTime() - FILTERED_RETENTION_DAYS * DAY_MS);
  await db.delete(items).where(and(eq(items.state, "filtered"), lt(items.collectedAt, cutoff)));

  await db.insert(collectRuns).values({
    startedAt,
    finishedAt,
    sourcesOk: sources.filter((source) => source.status === "ok").length,
    sourcesFailed: sources.filter((source) => source.status === "error").length,
    itemsNew: sources.reduce((total, source) => total + source.inserted, 0),
    itemsFiltered: sources.reduce((total, source) => total + source.filtered, 0),
  });

  return { startedAt, finishedAt, sources };
}

/** 1 when every source failed (and there was at least one), else 0. */
export function exitCodeFor(report: CollectReport): 0 | 1 {
  const { sources } = report;
  return sources.length > 0 && sources.every((source) => source.status === "error") ? 1 : 0;
}
