/*
 * The Markdown of a digest or an article as plain text, for the places that cannot render it: the description
 * of a shared link. It is a reading aid, not a parser: it drops the marks a reader would otherwise see (`##`,
 * `**`, the addresses of links) and keeps the words.
 */

/** Marks a backslash can escape in Markdown: the ASCII punctuation. */
const ESCAPE = /\\([!-/:-@[-`{-~])/g;
const PLACEHOLDER = /\u0000(\d+)\u0000/g;
/** A line opening a block of raw HTML, up to the next blank line: the common block tags of CommonMark. */
const HTML_BLOCK =
  /^ {0,3}<(?:!--|\/?(?:script|style|pre|textarea|address|article|aside|blockquote|details|div|dl|fieldset|figure|footer|form|h[1-6]|header|hr|iframe|li|main|nav|ol|p|section|table|ul)\b)[^\n]*(?:\n(?![ \t]*\n)[^\n]*)*/gim;

/** The words of a Markdown text on one line, without its marks, raw HTML or link addresses. */
export function markdownToText(markdown: string): string {
  // Escaped characters are set aside first, so that the steps below do not read them as marks.
  const escaped: string[] = [];
  const text = markdown
    .replace(/\u0000/g, "")
    .replace(ESCAPE, (_match, character: string) => `\u0000${escaped.push(character) - 1}\u0000`)
    // Fenced code is left out whole, like raw HTML tags: neither reads well as a sentence.
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(\n {0,3}\1[^\n]*|$)/gm, " ")
    // An HTML block (a script, a div… opening a line) is dropped whole, as the renderer does; inline tags lose
    // their marks and keep their words.
    .replace(HTML_BLOCK, " ")
    .replace(/<[^>\n]*>/g, " ")
    // A link address may hold one level of parentheses, such as `javascript:alert(1)`.
    .replace(/!?\[([^\]]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/^ {0,3}([-*_])( *\1){2,} *$/gm, " ")
    .replace(/^ {0,3}(#{1,6}|>+|[-*+]|\d{1,9}[.)])[ \t]+/gm, "")
    .replace(/\*\*|~~|`+|\*/g, "")
    // An underscore marks emphasis only at the edge of a word: snake_case stays as it is.
    .replace(/(^|[\s([])_+|_+(?=[\s).,;:!?\]]|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text.replace(PLACEHOLDER, (_match, index: string) => escaped[Number(index)] ?? "");
}

/** `text` cut to `max` characters at most, at the end of a word, with an ellipsis when it was cut. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:!?]+$/, "")}…`;
}
