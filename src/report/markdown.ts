import { escapeMarkdown } from "@/digests/prefill";
import type { Cell, ReportBlock, TextPart } from "./document";

/*
 * The report as Markdown that Google Docs, Word and the usual converters read the same way: headings, one-line
 * paragraphs, lists, links and plain tables, no HTML.
 */

/** Text on one line, with nothing Markdown would read as formatting: an entity such as `&lt;` stays as written too. */
function escapeText(text: string): string {
  return escapeMarkdown(text).replace(/&(?=#?\w+;)/g, "\\&");
}

/** An address that cannot end its link, its table cell or its line. */
function linkAddress(href: string): string {
  return href.replace(/[\s()<>|\\]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

function part(value: string | TextPart): string {
  if (typeof value === "string") {
    // The spaces around a link are part of the sentence, and escaping trims.
    const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(value) ?? ["", "", value, ""];
    return `${before && " "}${escapeText(text)}${after && " "}`;
  }
  const text = escapeText(value.text);
  const linked = value.href ? `[${text}](${linkAddress(value.href)})` : text;
  return value.strong ? `**${linked}**` : linked;
}

/** A line of text; what would start a list or a numbered line at its beginning is escaped. */
function line(parts: ReadonlyArray<string | TextPart>): string {
  return parts
    .map(part)
    .join("")
    .replace(/^([-+=])/, "\\$1")
    .replace(/^(\d+)([.)])/, "$1\\$2");
}

const cell = (value: Cell) => (typeof value === "number" ? String(value) : part(value));
const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

function block(value: ReportBlock): string {
  switch (value.kind) {
    case "heading":
      return `${"#".repeat(value.level)} ${escapeText(value.text)}`;
    case "paragraph":
      return line(value.parts);
    case "list":
      return value.items.map((item) => `- ${line(item)}`).join("\n");
    case "table":
      return [
        row(value.columns.map((column) => cell(column.name))),
        row(value.columns.map((column) => (column.numeric ? "---:" : "---"))),
        ...value.rows.map((cells) => row(cells.map(cell))),
      ].join("\n");
  }
}

export function reportMarkdown(blocks: readonly ReportBlock[]): string {
  return `${blocks.map(block).join("\n\n")}\n`;
}
