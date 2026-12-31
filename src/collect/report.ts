import type { CollectReport } from "./run";
import { DISCARDED_EXCERPT_RETENTION_DAYS, UNSORTED_RETENTION_DAYS } from "./tidy";

const HEADERS = ["source", "status", "fetched", "new", "filtered", "duplicates", "known", "too old", "dropped", "error"];
const MARKDOWN_HEADERS = ["Source", "Status", "Fetched", "New", "Filtered", "Duplicates", "Known", "Too old", "Dropped", "Error"];
const NUMERIC_COLUMNS = new Set([2, 3, 4, 5, 6, 7, 8]);

function rowOf(source: CollectReport["sources"][number]): string[] {
  return [
    source.id,
    source.notModified ? "unchanged" : source.status,
    String(source.fetched),
    String(source.inserted),
    String(source.filtered),
    String(source.duplicates),
    String(source.known),
    String(source.tooOld),
    String(source.dropped),
    source.error ?? "",
  ];
}

function totalsLine(report: CollectReport): string {
  const { sources } = report;
  const sum = (pick: (source: CollectReport["sources"][number]) => number) =>
    sources.reduce((total, source) => total + pick(source), 0);
  const count = (status: CollectReport["sources"][number]["status"]) => sources.filter((source) => source.status === status).length;
  const [skipped, postponed] = [count("skipped"), count("postponed")];
  const unchanged = sources.filter((source) => source.notModified).length;
  return (
    `${sources.length} ${sources.length === 1 ? "source" : "sources"}: ${count("ok")} ok${unchanged > 0 ? ` (${unchanged} unchanged)` : ""}, ${count("error")} failed` +
    `${skipped > 0 ? `, ${skipped} skipped` : ""}${postponed > 0 ? `, ${postponed} postponed` : ""}; ` +
    `fetched ${sum((s) => s.fetched)}, new ${sum((s) => s.inserted)}, filtered ${sum((s) => s.filtered)}, ` +
    `duplicates ${sum((s) => s.duplicates)}, known ${sum((s) => s.known)}, too old ${sum((s) => s.tooOld)}, dropped ${sum((s) => s.dropped)}`
  );
}

function renderText(rows: string[][]): string[] {
  const table = [HEADERS, ...rows];
  const widths = HEADERS.map((_, column) => Math.max(...table.map((row) => row[column].length)));
  return table.map((row) =>
    row
      .map((cell, column) => {
        if (NUMERIC_COLUMNS.has(column)) return cell.padStart(widths[column]);
        return column === row.length - 1 ? cell : cell.padEnd(widths[column]);
      })
      .join("  ")
      .trimEnd(),
  );
}

function renderMarkdown(rows: string[][]): string[] {
  const escape = (cell: string) => cell.replace(/\|/g, "\\|");
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const separator = HEADERS.map((_, column) => (NUMERIC_COLUMNS.has(column) ? "---:" : "---"));
  return [line(MARKDOWN_HEADERS), line(separator), ...rows.map((row) => line(row.map(escape)))];
}

/** The items whose excerpt this run deleted for good, if any, one line per reason: the log keeps a trace of them. */
function tidiedLines({ tidied: { expired, excerptsBlanked } }: CollectReport, format: "text" | "markdown"): string[] {
  const lines: string[] = [];
  if (expired > 0) {
    lines.push(`${expired} ${expired === 1 ? "item" : "items"} expired, left unsorted for more than ${UNSORTED_RETENTION_DAYS} days`);
  }
  if (excerptsBlanked > 0) {
    const what = excerptsBlanked === 1 ? "excerpt deleted, of an item" : "excerpts deleted, of items";
    lines.push(`${excerptsBlanked} ${what} discarded more than ${DISCARDED_EXCERPT_RETENTION_DAYS} days ago`);
  }
  // Markdown would join two lines that follow each other.
  return format === "markdown" ? lines.flatMap((line) => ["", line]) : lines;
}

/**
 * One row per source and a totals line, as plain aligned text or as a Markdown table; then a line for the items
 * that expired and one for the excerpts of discarded items that were deleted, when there are any.
 */
export function renderReport(report: CollectReport, format: "text" | "markdown"): string {
  const tidied = tidiedLines(report, format);
  if (report.sources.length === 0) return ["0 sources", ...tidied].join("\n");
  const rows = report.sources.map(rowOf);
  const table = format === "text" ? renderText(rows) : renderMarkdown(rows);
  return [...table, ...(format === "markdown" ? [""] : []), totalsLine(report), ...tidied].join("\n");
}
