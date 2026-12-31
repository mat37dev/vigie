import { and, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { fold } from "@/collect/filter";

/*
 * The search of the inbox and of the Retained page. Like the pack terms, it ignores case and accents: the
 * words typed are folded by the collector's own function, and the stored text is folded in SQL the same way.
 * Postgres's `unaccent` would need an extension on both the hosted database and the in-memory one of the
 * tests, so the accents are mapped with `translate`, which every Postgres has.
 */

/** Longest search kept; the rest is cut. */
export const SEARCH_MAX_LENGTH = 100;

// Each accented letter of the first string becomes the letter at the same place in the second. Capitals are
// mapped too: `lower` only knows the ASCII letters under some database locales. Only letters that `fold`
// takes apart are listed (not ø or œ, which it keeps), so both sides always agree.
const ACCENTED = "ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖòóôõöÙÚÛÜùúûüÝŸýÿ‘’ʼ`";
const PLAIN = "aaaaaaaaaaaacceeeeeeeeiiiiiiiinnoooooooooouuuuuuuuyyyy''''";

/**
 * The search of a query string: trimmed, inner spaces collapsed, cut to the maximum; undefined when empty. Control
 * characters count as spaces, and half of a character left by the cut goes: Postgres refuses a text with a NUL.
 */
export function parseSearch(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const search = value
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, SEARCH_MAX_LENGTH)
    .replace(/\p{Cs}/gu, "")
    .trim();
  return search === "" ? undefined : search;
}

/** The words of a search, folded like the pack terms, each once. */
export function searchWords(search: string): string[] {
  return [...new Set(fold(search).split(" ").filter((word) => word !== ""))];
}

/** A word as a LIKE pattern that finds it anywhere: `%`, `_` and the escape character itself match literally. */
export function likePattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/** A text column folded in SQL like `fold` does in JavaScript: accents off, lower case, single spaces. */
export function foldedSql(column: SQLWrapper): SQL<string> {
  return sql<string>`regexp_replace(lower(translate(${column}, ${ACCENTED}, ${PLAIN})), '\\s+', ' ', 'g')`;
}

/**
 * The condition of a search: every word appears in one of the columns, in any order. Undefined without a
 * search, so it adds nothing to an `and`.
 */
export function matchesSearch(search: string | undefined, columns: readonly SQLWrapper[]): SQL | undefined {
  if (search === undefined) {
    return undefined;
  }
  const words = searchWords(search);
  if (words.length === 0) {
    return undefined;
  }
  return and(
    ...words.map((word) =>
      or(...columns.map((column) => sql`${foldedSql(column)} like ${likePattern(word)} escape '\\'`)),
    ),
  );
}
