/** The most rows a section of a script's report lists; the rest is counted. */
export const REPORT_MAX_ROWS = 50;
const TITLE_MAX = 60;

/** Rows aligned in columns, under their headers. */
export function table(headers: string[], rows: string[][]): string[] {
  const lines = [headers, ...rows];
  const widths = headers.map((_, column) => Math.max(...lines.map((line) => line[column].length)));
  return lines.map((line) =>
    line
      .map((cell, column) => (column === line.length - 1 ? cell : cell.padEnd(widths[column])))
      .join("  ")
      .trimEnd(),
  );
}

export function shortTitle(title: string): string {
  const flat = title.replace(/\s+/g, " ").trim();
  return flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX - 1).trimEnd()}…` : flat;
}
