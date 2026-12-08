import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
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
import type { Connector } from "./connectors";
import { matchItem } from "./filter";
import { canonicalUrl, urlHash } from "./normalize";

export const FIRST_RUN_MAX_AGE_DAYS = 14;
export const FILTERED_RETENTION_DAYS = 90;
export const SOURCE_CONCURRENCY = 4;

const DAY_MS = 24 * 60 * 60 * 1000;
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
};

export type CollectReport = { startedAt: Date; finishedAt: Date; sources: SourceReport[] };

export type CollectDeps = {
  connectors: Record<string, Connector>;
  fetch: typeof fetch;
  now: () => Date;
};

type Job = { pack: Pack; config: SourceConfig; row: Source };

/** One-line, bounded description of a failure. */
function describeError(error: unknown): string {
  const raw = error instanceof Error ? error.message || error.name : String(error);
  return raw.replace(/\s+/g, " ").trim().slice(0, ERROR_MAX) || "unknown error";
}

/** Run `task` over `list` with at most `limit` tasks in flight; results keep the order of `list`. */
async function mapWithLimit<T, R>(list: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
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

async function recordFailure(db: Db, job: Job, now: Date, message: string): Promise<SourceReport> {
  await db
    .update(sourcesTable)
    .set({ lastRunAt: now, lastStatus: "error", lastError: message })
    .where(eq(sourcesTable.id, job.row.id));
  return { id: job.row.id, status: "error", error: message, fetched: 0, inserted: 0, filtered: 0, duplicates: 0, tooOld: 0 };
}

async function collectSource(db: Db, job: Job, deps: CollectDeps): Promise<SourceReport> {
  const { pack, config, row } = job;
  const now = deps.now();
  const connector: Connector | undefined = deps.connectors[config.type];
  if (!connector) return recordFailure(db, job, now, `no connector for type ${config.type}`);

  // Decided before the fetch: a source that never succeeded only takes recent entries.
  const firstRun = row.lastSuccessAt === null;
  const oldest = now.getTime() - FIRST_RUN_MAX_AGE_DAYS * DAY_MS;

  let entries;
  try {
    entries = await connector(config, { fetch: deps.fetch, now: deps.now });
  } catch (error) {
    return recordFailure(db, job, now, describeError(error));
  }

  let tooOld = 0;
  let duplicates = 0;
  const seen = new Set<string>();
  const rows: NewItem[] = [];
  for (const entry of entries) {
    const url = canonicalUrl(entry.url);
    if (url === null) continue;
    if (firstRun && entry.publishedAt !== null && entry.publishedAt.getTime() < oldest) {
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
      sourceId: row.id,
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

  let inserted = 0;
  let filtered = 0;
  if (rows.length > 0) {
    const stored = await db
      .insert(items)
      .values(rows)
      .onConflictDoNothing({ target: [items.packId, items.urlHash] })
      .returning({ state: items.state });
    inserted = stored.filter((item) => item.state === "new").length;
    filtered = stored.length - inserted;
    duplicates += rows.length - stored.length;
  }

  await db
    .insert(sourceStats)
    .values({
      sourceId: row.id,
      day: now.toISOString().slice(0, 10),
      newCount: inserted,
      filteredCount: filtered,
      duplicateCount: duplicates,
    })
    .onConflictDoUpdate({
      target: [sourceStats.sourceId, sourceStats.day],
      set: {
        newCount: sql`${sourceStats.newCount} + excluded.new_count`,
        filteredCount: sql`${sourceStats.filteredCount} + excluded.filtered_count`,
        duplicateCount: sql`${sourceStats.duplicateCount} + excluded.duplicate_count`,
      },
    });

  await db
    .update(sourcesTable)
    .set({ lastRunAt: now, lastSuccessAt: now, lastStatus: "ok", lastError: null })
    .where(eq(sourcesTable.id, row.id));

  return { id: row.id, status: "ok", fetched: entries.length, inserted, filtered, duplicates, tooOld };
}

async function loadJobs(db: Db, packs: Pack[]): Promise<Job[]> {
  const wanted = packs.flatMap((pack) =>
    pack.sources.map((config) => ({ pack, config, id: `${pack.config.id}/${config.id}` })),
  );
  if (wanted.length === 0) return [];

  const rows = await db
    .select()
    .from(sourcesTable)
    .where(and(inArray(sourcesTable.id, wanted.map((source) => source.id)), isNull(sourcesTable.removedAt)));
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
