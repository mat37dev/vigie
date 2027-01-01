import type { SourceConfig } from "@/packs/schema";

export type Lang = SourceConfig["lang"];

/*
 * Only two languages matter, on titles of a few words full of product names and of English terms. Their small words
 * tell them apart, and say nothing when there is a doubt, which is what is wanted: a wrong language costs more than
 * the one of the source. A word that both languages write is in no list ("on", "plus", "or", "me", "son", "as").
 */
const wordSet = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/));

const FRENCH = wordSet(`
  le les du des une au aux ce cet cette ces sa ses leur leurs nos notre vos votre
  je elle ils elles nous vous qui quoi dont où
  et donc car ni ne pas
  dans avec sans sous sur pour par chez vers depuis pendant avant après dès selon contre
  sont ont être avoir était fait faire peut peuvent doit doivent faut va vont
  comment pourquoi quand quel quelle quels quelles combien voici
  très aussi encore toujours déjà moins mieux même tout tous toute toutes chaque
`);

/**
 * French words that Spanish, Italian, Portuguese or Dutch write too. Like the accents, they only count beside a word
 * of the list above.
 */
const SHARED_FRENCH = wordSet("de la un en que se mais il tu entre");

const ENGLISH = wordSet(`
  the an of to for with from by at into about between over through without within beyond
  and but if then than because while
  is are was were be been being has have had does did can could will would should must
  i we you he she they it your our their his her its my them
  this that these those there here
  how what why when where who which
  not now just only more most some any every
`);

/** Small words of the neighbouring languages, so that one of them is not taken for French or English. */
const OTHERS = wordSet(`
  el los las del una unos por para con como más muy pero y
  lo gli della delle dei di che per nel nella sotto dopo sono è perché più
  os um uma não com em na nos dos das ao mais
  der die das und für mit von ist auf den dem ein eine nicht zu im wie wird
  het een voor van niet zijn wordt naar ook hoe wat
`);

/** An address, a hashtag or a name with a dot: their words are not those of a sentence. */
const NOT_PROSE = /https?:\/\/\S+|[#@][\p{L}\p{N}_-]+|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/** "l'IA", "d'un", "qu'il": an article or a pronoun cut before a vowel. */
const ELISION = /^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu)'(?=\p{L})/u;
/** "don't", "it's", "we're". The possessive alone says nothing: a name keeps it in French ("McDonald's"). */
const CONTRACTION = /^(?:\p{L}+n't|(?:it|that|what|here|there|let|he|she|who)'s|\p{L}+'(?:re|ve|ll)|i'(?:m|d))$/u;
/** What French does not write (the Italian "-ità" among it), and the letters it writes and English does not. */
const FOREIGN_SPELLING = /[áíóúñãõäöüßåøæìòış]|ità$/u;
const FRENCH_LETTER = /[àâçèéêëîïôùûœ]/u;

/** The marks a winner needs, and how many it needs for each one that points elsewhere. */
const MIN_MARKS = 2;
const MARGIN = 3;

type Verdict = Lang | "other" | null;

/** Whether at least a quarter of the letters are of another alphabet. */
function isNotLatin(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = text.match(/\p{Script=Latin}/gu) ?? [];
  return letters.length > 0 && latin.length < letters.length * 0.75;
}

/** The language of one text from its marks; `other` for a third language, null in doubt. */
function verdictOf(raw: string): Verdict {
  const text = raw.normalize("NFC").replace(/[\u2018\u2019\u02bc`]/g, "'").replace(NOT_PROSE, " ");
  if (isNotLatin(text)) return "other";
  // "IT", "US", "CES": an abbreviation is not the word it looks like, unless everything is in capitals.
  const shouted = !/\p{Ll}/u.test(text);

  let french = 0;
  let shared = 0;
  let english = 0;
  let other = 0;
  for (const word of text.match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? []) {
    if (!shouted && word.length > 1 && !word.includes("'") && word === word.toUpperCase()) continue;
    const key = word.toLowerCase();
    // An accent in a capitalised word is often one of a name ("Beyoncé", "Telefónica").
    const common = shouted || word[0] === key[0];
    if (ENGLISH.has(key) || CONTRACTION.test(key)) english += 1;
    else if (FRENCH.has(key) || ELISION.test(key)) french += 1;
    else if (SHARED_FRENCH.has(key)) shared += 1;
    else if (OTHERS.has(key) || (common && FOREIGN_SPELLING.test(key))) other += 1;
    else if (common && FRENCH_LETTER.test(key)) shared += 1;
  }
  // Shared marks do not make a text French on their own, but they do speak against English.
  const againstEnglish = french + shared + other;
  if (french > 0) french += shared;

  if (other >= MIN_MARKS && other >= Math.max(french, english)) return "other";
  if (french >= MIN_MARKS && french >= MARGIN * (english + other)) return "fr";
  if (english >= MIN_MARKS && english >= MARGIN * againstEnglish) return "en";
  return null;
}

/**
 * The language of an item from its title and its excerpt, or null in doubt: too few words, both languages, or a
 * third one. The title and the excerpt are read apart, since a feed may wrap a title in sentences of its own
 * language ("Discover how..."): when they disagree, nothing is decided.
 */
export function detectLang(text: { title: string; excerpt: string }): Lang | null {
  const title = verdictOf(text.title);
  const excerpt = verdictOf(text.excerpt);
  const found = title ?? excerpt;
  if (found === null || found === "other") return null;
  return excerpt === null || excerpt === found ? found : null;
}

/** The language an item is stored with: the one found in its text, else the one of its source. */
export function itemLang(text: { title: string; excerpt: string }, sourceLang: Lang): Lang {
  return detectLang(text) ?? sourceLang;
}
