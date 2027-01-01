import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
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
import { isPostponed, isResting } from "./backoff";
import { type Connector, ConnectorError, type ConnectorResult, NotModifiedError, type RawEntry } from "./connectors";
import { matchItem } from "./filter";
import { itemFormat } from "./format";
import { itemLang } from "./language";
import { canonicalUrl, formerUrlHashes, sha256, urlHash } from "./normalize";
import { adoptStoredLinks } from "./rehash";
import { type TidiedItems, tidyItems } from "./tidy";

export const MAX_AGE_DAYS = 14;
export const SOURCE_CONCURRENCY = 4;

export const DAY_MS = 24 * 60 * 60 * 1000;
const ERROR_MAX = 300;

/**
 * What one source gave in one run. For a source that did not fail and whose connector dropped nothing,
 * `fetched = inserted + filtered + duplicates + known + tooOld + dropped`: each entry is counted once.
 *
 * The counters are events of a source, not distinct items: a link that one source stored as filtered and
 * another source of the pack later promoted counts as filtered for the first and as new for the second.
 */
export type SourceReport = {
  id: string;
  /**
   * `skipped`: not tried at this run, because it failed many times in a row (see `isResting`). `postponed`: its site
   * asked to wait, at this run or at one before (see `isPostponed`). Both are neither read nor failed.
   */
  status: "ok" | "error" | "skipped" | "postponed";
  /** Why the source failed; for a skipped or postponed one, why its last attempt did. */
  error?: string;
  /** Set on a source that was read (`ok`) and answered that nothing changed since the last time: it gave no entry. */
  notModified?: true;
  fetched: number;
  /** Entries stored as new items, among them the filtered items this source promoted. */
  inserted: number;
  /** Entries stored as filtered. */
  filtered: number;
  /**
   * Links the pack already had from another source, which this source gave for the first time. Counted once
   * per item and per source, not at every run.
   */
  duplicates: number;
  /** Entries already known: the same source gave the link before, another source gave it again at a later run, or it is repeated in the batch. */
  known: number;
  tooOld: number;
  /** Entries lost because they cannot be used: left out by the connector, or with a link that is no http(s) address. */
  dropped: number;
};

export type CollectReport = { startedAt: Date; finishedAt: Date; sources: SourceReport[]; tidied: TidiedItems };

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

type BuiltRows = {
  rows: NewItem[];
  /** For the hash of each row, those its link may still be stored under (`adoptStoredLinks`). */
  formerHashes: Map<string, string[]>;
  tooOld: number;
  known: number;
  dropped: number;
};

/**
 * Turn raw entries into item rows: canonical URL, age limit, de-duplication inside the batch, filter state.
 * An entry is too old when it was published more than `MAX_AGE_DAYS` before `since`. An entry whose link is not
 * an http(s) address is dropped. A link repeated inside the batch gives one row and counts the others as known.
 * The rows are sorted by `url_hash`.
 */
export function buildRows(
  entries: RawEntry[],
  context: { pack: Pack; config: SourceConfig; sourceId: string; now: Date; since: Date },
): BuiltRows {
  const { pack, config, sourceId, now, since } = context;
  const oldest = since.getTime() - MAX_AGE_DAYS * DAY_MS;
  let tooOld = 0;
  let known = 0;
  let dropped = 0;
  const formerHashes = new Map<string, string[]>();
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
    const seen = formerHashes.get(hash);
    // Two forms of the link in the batch may each be stored under their own former hash.
    formerHashes.set(hash, [...(seen ?? []), ...formerUrlHashes(entry.url)]);
    if (seen) {
      known += 1;
      continue;
    }
    const { passes, axes, terms } = matchItem(entry, pack.config, config.filter, config.exclude);
    rows.push({
      packId: pack.config.id,
      sourceId,
      url,
      urlHash: hash,
      title: entry.title,
      excerpt: entry.excerpt,
      lang: itemLang(entry, config.lang),
      publishedAt: entry.publishedAt,
      collectedAt: now,
      state: passes ? "new" : "filtered",
      axes,
      matchedTerms: terms,
      format: entry.format ?? itemFormat(url),
    });
  }
  // The order in which every write locks the items (`itemLockOrder`), so that none can deadlock with this one.
  rows.sort((a, b) => (a.urlHash < b.urlHash ? -1 : a.urlHash > b.urlHash ? 1 : 0));
  return { rows, formerHashes, tooOld, known, dropped };
}

/** What happened to one row given to `storeItems`. A row that left no trace is not listed: its entry is known. */
export type StoredItem = {
  id: number;
  state: NewItem["state"];
  /**
   * `inserted`: a new item. `promoted`: an item stored as filtered (or expired, with `revive`), now new and attached
   * to this source.
   * `sighted`: an item of another source, which now lists this source in `also_seen_in`: a duplicate.
   */
  outcome: "inserted" | "promoted" | "sighted";
};

/**
 * Insert item rows of one pack, in one statement. An item first stored as filtered becomes new when it is later
 * given as passing (by another source of the pack, by the same one once the pack terms changed, or by a member
 * who adds it by hand). A link that another source stored is not changed, except that this source is added to
 * the item's `also_seen_in`, once: that is what tells a duplicate from an entry already known. Any other
 * existing row is left alone and not returned. A promotion by another source attaches the item to that source
 * and keeps the previous one in `also_seen_in`.
 *
 * An expired item is one of those left alone: a feed that still lists an old link must not bring it back. With
 * `revive`, for a member who adds the link by hand, it becomes new like a filtered one.
 */
export async function storeItems(db: Db, rows: NewItem[], opts: { revive?: boolean } = {}): Promise<StoredItem[]> {
  const promotable = opts.revive ? sql`${items.state} in ('filtered', 'expired')` : sql`${items.state} = 'filtered'`;
  const promotes = sql`(${promotable} and excluded.state = 'new')`;
  const sighted = sql`(${items.sourceId} <> excluded.source_id and not excluded.source_id = any(${items.alsoSeenIn}))`;
  // In DO UPDATE every expression reads the row as it was before the update.
  const whenPromoted = (promoted: SQL, kept: SQL) => sql`case when ${promotes} then ${promoted} else ${kept} end`;
  const stored = await db
    .insert(items)
    .values(rows)
    .onConflictDoUpdate({
      target: [items.packId, items.urlHash],
      set: {
        state: whenPromoted(sql`excluded.state`, sql`${items.state}`),
        axes: whenPromoted(sql`excluded.axes`, sql`${items.axes}`),
        // Those of the entry that lets the item in; none for one a member adds by hand.
        matchedTerms: whenPromoted(sql`excluded.matched_terms`, sql`${items.matchedTerms}`),
        sourceId: whenPromoted(sql`excluded.source_id`, sql`${items.sourceId}`),
        title: whenPromoted(sql`excluded.title`, sql`${items.title}`),
        excerpt: whenPromoted(sql`excluded.excerpt`, sql`${items.excerpt}`),
        lang: whenPromoted(sql`excluded.lang`, sql`${items.lang}`),
        publishedAt: whenPromoted(sql`excluded.published_at`, sql`${items.publishedAt}`),
        collectedAt: whenPromoted(sql`excluded.collected_at`, sql`${items.collectedAt}`),
        sourceLabel: whenPromoted(sql`excluded.source_label`, sql`${items.sourceLabel}`),
        addedBy: whenPromoted(sql`excluded.added_by`, sql`${items.addedBy}`),
        format: whenPromoted(sql`excluded.format`, sql`${items.format}`),
        // The date an expired item left the inbox.
        decidedAt: whenPromoted(sql`null`, sql`${items.decidedAt}`),
        // A promotion by another source moves the item to that source: the previous one becomes the other source.
        alsoSeenIn: sql`case
          when ${promotes} and ${items.sourceId} <> excluded.source_id
            then array_append(array_remove(${items.alsoSeenIn}, excluded.source_id), ${items.sourceId})
          when ${sighted} then array_append(${items.alsoSeenIn}, excluded.source_id)
          else ${items.alsoSeenIn}
        end`,
      },
      setWhere: sql`${promotes} or ${sighted}`,
    })
    .returning({
      id: items.id,
      urlHash: items.urlHash,
      state: items.state,
      sourceId: items.sourceId,
      // xmax is 0 on a row that was just inserted, and is the updating transaction on one that was updated.
      inserted: sql<boolean>`(xmax = 0)`,
    });

  const given = new Map(rows.map((row) => [row.urlHash, row.sourceId]));
  return stored.map(({ id, urlHash, state, sourceId, inserted }) => ({
    id,
    state,
    // An updated row that now belongs to the source of the entry was promoted; otherwise it was only sighted.
    outcome: inserted ? "inserted" : sourceId === given.get(urlHash) ? "promoted" : "sighted",
  }));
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

/**
 * What the reading of a source depends on besides its answer, as one hash: its settings, what the pack filters with,
 * and the day (UTC). An answer that did not change is only passed over while this is the same.
 *
 * - An entry set aside by the terms comes back when they change because its feed is read again.
 * - The day makes the first run of each day read every feed in full. It bounds what a site that wrongly answers
 *   "nothing changed" can hide to a day, well within the age limit, and lets a new version of the collector
 *   read again what the one before read badly.
 */
export function readingKey(pack: Pack, config: SourceConfig, now: Date): string {
  const { terms, exclude, axes } = pack.config;
  return sha256(JSON.stringify([terms, exclude, axes, config, now.toISOString().slice(0, 10)]));
}

/** Ask the connector for the entries; null when the source answers that nothing changed. */
async function readSource(connector: Connector, job: Job, deps: CollectDeps, key: string): Promise<ConnectorResult | null> {
  const { etag, lastModified, readingKey: storedKey } = job.row;
  const validators = storedKey === key ? { etag, lastModified } : undefined;
  try {
    return await connector(job.config, { fetch: deps.fetch, now: deps.now, validators });
  } catch (error) {
    if (error instanceof NotModifiedError) return null;
    throw error;
  }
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
  const key = readingKey(pack, config, now);
  const answer = await readSource(connector, job, deps, key);
  // An unchanged source is a reading without entries: the rest is the same.
  const { entries, dropped: droppedByConnector } = answer ?? { entries: [], dropped: 0 };
  const built = buildRows(entries, { pack, config, sourceId: row.id, now, since });
  const { rows, tooOld } = built;
  const dropped = droppedByConnector + built.dropped;

  // On its own, before the rest: whatever happens next, these hashes are right.
  await adoptStoredLinks(db, pack.config.id, built.formerHashes);

  // The items, the counters, the status of the source and the version of its answer are stored together: a failure
  // keeps none of them, so the next run asks for the same answer again.
  const counts = await db.transaction(async (tx) => {
    let inserted = 0;
    let filtered = 0;
    let duplicates = 0;
    const stored = rows.length > 0 ? await storeItems(tx, rows) : [];
    for (const item of stored) {
      if (item.outcome === "sighted") duplicates += 1;
      else if (item.state === "new") inserted += 1;
      else filtered += 1;
    }
    await addSourceStats(tx, row.id, now, { newCount: inserted, filteredCount: filtered, duplicateCount: duplicates });
    await tx
      .update(sourcesTable)
      .set({
        lastRunAt: now,
        lastSuccessAt: now,
        lastStatus: "ok",
        lastError: null,
        consecutiveFailures: 0,
        retryAt: null,
        ...(answer
          ? {
              etag: answer.validators?.etag ?? null,
              lastModified: answer.validators?.lastModified ?? null,
              readingKey: key,
            }
          : {}),
      })
      .where(eq(sourcesTable.id, row.id));
    return { inserted, filtered, duplicates, known: built.known + rows.length - stored.length };
  });

  return {
    id: row.id,
    status: "ok",
    ...(answer ? {} : { notModified: true }),
    fetched: entries.length,
    ...counts,
    tooOld,
    dropped,
  };
}

const NOTHING = { fetched: 0, inserted: 0, filtered: 0, duplicates: 0, known: 0, tooOld: 0, dropped: 0 };

/** The report of a source whose site asked to wait. */
function postponedReport(id: string, message: string | null, retryAt: Date): SourceReport {
  const until = `not tried again before ${retryAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return { id, status: "postponed", error: message ? `${message}, ${until}` : until, ...NOTHING };
}

/**
 * Collect one source. A failure, from the connector or the database, becomes an error report, or a postponed one
 * when the site asked to wait.
 */
async function collectSource(db: Db, job: Job, deps: CollectDeps): Promise<SourceReport> {
  const now = deps.now();
  try {
    return await fetchAndStore(db, job, deps, now);
  } catch (error) {
    const message = describeError(error);
    const retryAt = error instanceof ConnectorError ? error.retryAt : null;
    try {
      await db
        .update(sourcesTable)
        .set({
          lastRunAt: now,
          lastStatus: retryAt ? "postponed" : "error",
          lastError: message,
          retryAt,
          consecutiveFailures: sql`${sourcesTable.consecutiveFailures} + 1`,
        })
        .where(eq(sourcesTable.id, job.row.id));
    } catch {
      // The report still carries the error; a failing bookkeeping write must not stop the other sources.
    }
    if (retryAt) return postponedReport(job.row.id, message, retryAt);
    return { id: job.row.id, status: "error", error: message, ...NOTHING };
  }
}

/** The report of a source this run must not try, else null. */
function leftAlone(row: Source, now: Date): SourceReport | null {
  if (row.retryAt && isPostponed(row, now)) return postponedReport(row.id, row.lastError, row.retryAt);
  if (isResting(row, now)) return { id: row.id, status: "skipped", error: row.lastError ?? undefined, ...NOTHING };
  return null;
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
 * (`syncPacks`): a source without a database row is not collected. A source that failed many times in a row is
 * left alone between its spaced attempts, and one whose site asked to wait until then: nothing is written about it,
 * and it counts neither as read nor as failed.
 */
export async function runCollect(db: Db, packs: Pack[], deps: CollectDeps): Promise<CollectReport> {
  const startedAt = deps.now();
  const jobs = await loadJobs(db, packs);
  const sources = await mapWithLimit(jobs, SOURCE_CONCURRENCY, async (job) =>
    leftAlone(job.row, startedAt) ?? collectSource(db, job, deps),
  );

  const finishedAt = deps.now();
  const tidied = await tidyItems(db, finishedAt);

  await db.insert(collectRuns).values({
    startedAt,
    finishedAt,
    sourcesOk: sources.filter((source) => source.status === "ok").length,
    sourcesFailed: sources.filter((source) => source.status === "error").length,
    itemsNew: sources.reduce((total, source) => total + source.inserted, 0),
    itemsFiltered: sources.reduce((total, source) => total + source.filtered, 0),
  });

  return { startedAt, finishedAt, sources, tidied };
}

/** 1 when no source could be read (and there was at least one), else 0. A skipped or postponed source was not read. */
export function exitCodeFor(report: CollectReport): 0 | 1 {
  const { sources } = report;
  return sources.length > 0 && !sources.some((source) => source.status === "ok") ? 1 : 0;
}
