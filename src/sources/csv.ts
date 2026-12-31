/*
 * CSV for spreadsheets: comma-separated unless another separator is given, CRLF line ends (RFC 4180), and a byte
 * order mark so Excel reads the file as UTF-8 and keeps the accents.
 */

const BOM = "﻿";

/**
 * One cell. A value a spreadsheet would run as a formula (starting with =, +, -, @, a tab or a carriage return)
 * gets a leading apostrophe, so a source name can never become a formula in the reader's spreadsheet. A value
 * with a separator (a comma or a semicolon), a quote or a line break is quoted, its quotes doubled.
 */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",;\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A whole file: a header row, then one row per record, every cell escaped. An empty row leaves an empty line, between two tables. */
export function csvDocument(
  header: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number>>,
  separator: "," | ";" = ",",
): string {
  return BOM + [header, ...rows].map((row) => row.map(csvCell).join(separator)).join("\r\n") + "\r\n";
}
