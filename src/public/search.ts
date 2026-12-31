import { fold } from "@/collect/filter";
import { parseSearch } from "@/inbox/search";

/*
 * The words a visitor searches the selection with. Anyone can type anything here: the text is bounded and cleaned
 * by `parseSearch`, and `matchesPublicSearch` (`queries.ts`) says which fields it may look into.
 */

/** The hyphens the pack terms know (see `compileTerm`): the plain one, U+2010, U+2011 and the en dash. */
export const HYPHENS = "-\u2010\u2011\u2013";

/**
 * The words of a search, folded like the pack terms, each once. A hyphen counts as a space, like in the pack terms,
 * but the two halves of the word stay side by side: `e-mail` finds "e mail", not any text with an "e" and "mail".
 */
export function publicSearchWords(search: string): string[] {
  const words = fold(search)
    .split(" ")
    .map((word) => word.replace(new RegExp(`[${HYPHENS}]+`, "g"), " ").trim());
  return [...new Set(words.filter((word) => word !== ""))];
}

/** The search of an address; undefined when it holds no word to find, such as a lone hyphen. */
export function parsePublicSearch(value: unknown): string | undefined {
  const search = parseSearch(value);
  return search !== undefined && publicSearchWords(search).length > 0 ? search : undefined;
}
