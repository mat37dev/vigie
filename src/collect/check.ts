import type { Pack, SourceConfig } from "@/packs/schema";
import type { Connector } from "./connectors";
import { matchItem } from "./filter";
import { mapWithLimit, SOURCE_CONCURRENCY } from "./run";

export type SourceCheck = {
  source: SourceConfig;
  status: "ok" | "error";
  error?: string;
  entries: number;
  /** Publication date of the most recent entry, or null when no entry has a date. */
  newest: Date | null;
  /** Entries that pass the filter of the source's own mode. */
  passing: number;
};

export type CheckSummary = {
  total: number;
  ok: number;
  frenchOk: number;
  /** Distinct categories among the sources that answered, sorted. */
  categories: string[];
};

export type CheckDeps = {
  connectors: Record<string, Connector>;
  fetch: typeof fetch;
  now: () => Date;
};

const ERROR_MAX = 200;

function describeError(error: unknown): string {
  const raw = error instanceof Error ? error.message || error.name : String(error);
  return raw.replace(/\s+/g, " ").trim().slice(0, ERROR_MAX) || "unknown error";
}

async function checkSource(pack: Pack, source: SourceConfig, deps: CheckDeps): Promise<SourceCheck> {
  try {
    const entries = await deps.connectors[source.type](source, { fetch: deps.fetch, now: deps.now });
    const dates = entries.flatMap((entry) => (entry.publishedAt ? [entry.publishedAt.getTime()] : []));
    return {
      source,
      status: "ok",
      entries: entries.length,
      newest: dates.length > 0 ? new Date(Math.max(...dates)) : null,
      passing: entries.filter((entry) => matchItem(entry, pack.config, source.filter).passes).length,
    };
  } catch (error) {
    return { source, status: "error", error: describeError(error), entries: 0, newest: null, passing: 0 };
  }
}

/** Query every source of the pack through its connector, a few at a time, and keep the order of the pack. */
export function checkPack(pack: Pack, deps: CheckDeps): Promise<SourceCheck[]> {
  return mapWithLimit(pack.sources, SOURCE_CONCURRENCY, (source) => checkSource(pack, source, deps));
}

export function summarizeCheck(rows: SourceCheck[]): CheckSummary {
  const ok = rows.filter((row) => row.status === "ok");
  return {
    total: rows.length,
    ok: ok.length,
    frenchOk: ok.filter((row) => row.source.lang === "fr").length,
    categories: [...new Set(ok.map((row) => row.source.category))].sort(),
  };
}

const HEADERS = ["source", "status", "entries", "newest", "passing"];

/** One row per source and a totals line, as plain text. */
export function renderCheck(rows: SourceCheck[]): string {
  const cells = rows.map((row) => [
    row.source.id,
    row.status === "ok" ? "ok" : `error: ${row.error ?? "unknown error"}`,
    String(row.entries),
    row.newest ? row.newest.toISOString().slice(0, 10) : "-",
    `${row.passing}/${row.entries}`,
  ]);
  const table = [HEADERS, ...cells];
  const widths = HEADERS.map((_, column) => Math.max(...table.map((line) => line[column].length)));
  const lines = table.map((line) =>
    line
      .map((cell, column) => {
        if (column === 2) return cell.padStart(widths[column]);
        return column === line.length - 1 ? cell : cell.padEnd(widths[column]);
      })
      .join("  ")
      .trimEnd(),
  );

  const summary = summarizeCheck(rows);
  const noun = summary.total === 1 ? "source" : "sources";
  lines.push(
    `${summary.total} ${noun}: ${summary.ok} ok, ${summary.frenchOk} French ok, ` +
      `${summary.categories.length} categories among ok sources (${summary.categories.join(", ")})`,
  );
  return lines.join("\n");
}
