import type { DigestLang } from "./fields";
import { parseDigestLang } from "./input";
import { parseWeek } from "./week";

/** Path of the private list of digests, for a locale and a pack (the default pack without one). */
export function digestsPath(locale: string, packId?: string): string {
  return `/${locale}/app/digests${packId ? `?pack=${encodeURIComponent(packId)}` : ""}`;
}

/** Path of the private page where a digest is written, for a locale. */
export function digestPath(locale: string, digestId: number): string {
  return `/${locale}/app/digests/${digestId}`;
}

/** Path of the public list of a pack's published digests, for a locale and a page. */
export function publicDigestsPath(locale: string, packId: string, page = 1): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/digests${page > 1 ? `?page=${page}` : ""}`;
}

/**
 * Path of the public page of a published digest. A pack has one digest per week and language, so the address
 * names both, such as `/fr/packs/salesforce/digests/2026-12-07-fr`: readable, and stable across corrections.
 */
export function publicDigestPath(locale: string, packId: string, week: string, lang: DigestLang): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/digests/${week}-${lang}`;
}

/** The week and language of a public digest address segment, such as `2026-12-07-fr`; null when it is not one. */
export function parseDigestSlug(value: unknown): { week: string; lang: DigestLang } | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2})-([a-z]{2})$/.exec(value);
  const week = match ? parseWeek(match[1]) : null;
  const lang = match ? parseDigestLang(match[2]) : null;
  return week && lang ? { week, lang } : null;
}
