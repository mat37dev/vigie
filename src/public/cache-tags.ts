import { parsePackId } from "./params";

/*
 * The tags of the cached public data, by which it is expired. Every entry has `PUBLIC_TAG`; one that belongs to a
 * single pack has the tag of the pack too. The figures that mix the packs (the home page, the list of packs, the
 * sitemap) only have the first.
 */

export const PUBLIC_TAG = "public";
export const PACK_TAG_PREFIX = "pack:";

/** Most tags in one refresh request: far more than there are packs. */
export const MAX_REVALIDATE_TAGS = 50;

/** The tag of what belongs to one pack. */
export function packTag(packId: string): string {
  return `${PACK_TAG_PREFIX}${packId}`;
}

/** A tag as a request names it, or null when it is not one the site uses. */
export function parseCacheTag(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  if (value === PUBLIC_TAG) {
    return value;
  }
  return value.startsWith(PACK_TAG_PREFIX) && parsePackId(value.slice(PACK_TAG_PREFIX.length)) !== null ? value : null;
}

/**
 * The tags a refresh request asks to expire, each once: those of `{ "tags": [...] }`, or every public page for an
 * empty request (null or `{}`). Null when the request is anything else, or names a tag the site does not use.
 */
export function parseRevalidateRequest(body: unknown): string[] | null {
  if (body === null) {
    return [PUBLIC_TAG];
  }
  if (typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  if (Object.keys(body).length === 0) {
    return [PUBLIC_TAG];
  }
  const { tags } = body as { tags?: unknown };
  if (!Array.isArray(tags) || tags.length === 0 || tags.length > MAX_REVALIDATE_TAGS) {
    return null;
  }
  const parsed = tags.map(parseCacheTag);
  return parsed.includes(null) ? null : [...new Set(parsed as string[])];
}
