import type { Pack, SourceConfig } from "@/packs/schema";
import type { Connector } from "./connectors";
import { buildRows, DAY_MS, describeError, mapWithLimit, SOURCE_CONCURRENCY } from "./run";

/** A source whose most recent entry is older than this many days is reported as stale. */
export const STALE_DAYS = 90;

export type SourceCheck = {
  source: SourceConfig;
  /** `stale`: the source answers but looks dead. It counts as ok everywhere else. */
  status: "ok" | "stale" | "error";
  error?: string;
  entries: number;
  /** Publication date of the most recent entry, or null when no entry has a date. */
  newest: Date | null;
  /** What a first collection of the source would store as new, as filtered, and refuse as too old or unusable. */
  newItems: number;
  filtered: number;
  tooOld: number;
  dropped: number;
};

export type CheckSummary = {
  total: number;
  /** Sources that answered, the stale ones included. */
  ok: number;
  stale: number;
  frenchOk: number;
  /** Distinct categories among the sources that answered, sorted. */
  categories: string[];
};

export type CheckDeps = {
  connectors: Record<string, Connector>;
  fetch: typeof fetch;
  now: () => Date;
};

/**
 * Stale when no entry has a date, or the most recent one is more than `STALE_DAYS` old. Only a feed can look
 * dead: a source of events, such as filings or stock moves, is quiet by nature.
 */
function isStale(source: SourceConfig, newest: Date | null, now: Date): boolean {
  if (source.type !== "rss") return false;
  return newest === null || now.getTime() - newest.getTime() > STALE_DAYS * DAY_MS;
}

async function checkSource(pack: Pack, source: SourceConfig, deps: CheckDeps): Promise<SourceCheck> {
  try {
    const { entries, dropped } = await deps.connectors[source.type](source, { fetch: deps.fetch, now: deps.now });
    // As a first run of the collector would: the age limit counts from now.
    const now = deps.now();
    const built = buildRows(entries, { pack, config: source, sourceId: `${pack.config.id}/${source.id}`, now, since: now });
    const dates = entries.flatMap((entry) => (entry.publishedAt ? [entry.publishedAt.getTime()] : []));
    const newest = dates.length > 0 ? new Date(Math.max(...dates)) : null;
    const newItems = built.rows.filter((row) => row.state === "new").length;
    return {
      source,
      status: isStale(source, newest, now) ? "stale" : "ok",
      entries: entries.length,
      newest,
      newItems,
      filtered: built.rows.length - newItems,
      tooOld: built.tooOld,
      dropped: dropped + built.dropped,
    };
  } catch (error) {
    return {
      source,
      status: "error",
      error: describeError(error),
      entries: 0,
      newest: null,
      newItems: 0,
      filtered: 0,
      tooOld: 0,
      dropped: 0,
    };
  }
}

/** Query every source of the pack through its connector, a few at a time, and keep the order of the pack. */
export function checkPack(pack: Pack, deps: CheckDeps): Promise<SourceCheck[]> {
  return mapWithLimit(pack.sources, SOURCE_CONCURRENCY, (source) => checkSource(pack, source, deps));
}

export function summarizeCheck(rows: SourceCheck[]): CheckSummary {
  const ok = rows.filter((row) => row.status !== "error");
  return {
    total: rows.length,
    ok: ok.length,
    stale: rows.filter((row) => row.status === "stale").length,
    frenchOk: ok.filter((row) => row.source.lang === "fr").length,
    categories: [...new Set(ok.map((row) => row.source.category))].sort(),
  };
}

const HEADERS = ["source", "status", "entries", "newest", "new", "filtered", "too old", "dropped"];
const NUMERIC_COLUMNS = new Set([2, 4, 5, 6, 7]);

/** One row per source and a totals line, as plain text. */
export function renderCheck(rows: SourceCheck[]): string {
  const cells = rows.map((row) => [
    row.source.id,
    row.status === "error" ? `error: ${row.error ?? "unknown error"}` : row.status,
    String(row.entries),
    row.newest ? row.newest.toISOString().slice(0, 10) : "-",
    String(row.newItems),
    String(row.filtered),
    String(row.tooOld),
    String(row.dropped),
  ]);
  const table = [HEADERS, ...cells];
  const widths = HEADERS.map((_, column) => Math.max(...table.map((line) => line[column].length)));
  const lines = table.map((line) =>
    line
      .map((cell, column) => (NUMERIC_COLUMNS.has(column) ? cell.padStart(widths[column]) : cell.padEnd(widths[column])))
      .join("  ")
      .trimEnd(),
  );

  const summary = summarizeCheck(rows);
  const noun = summary.total === 1 ? "source" : "sources";
  lines.push(
    `${summary.total} ${noun}: ${summary.ok} ok (${summary.stale} stale), ${summary.frenchOk} French ok; ` +
      `categories among ok sources: ${summary.categories.length} (${summary.categories.join(", ")})`,
  );
  return lines.join("\n");
}
