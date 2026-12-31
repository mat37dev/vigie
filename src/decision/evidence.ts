import { parseArticleSlug } from "@/articles/slug";
import { LOCALES } from "@/i18n/config";
import { parseItemId } from "@/inbox/params";

/*
 * What supports the decision of a pack is named by the address of its page, as a member copies it from the
 * browser: nothing to look up, and the pack file stays readable. Only the path counts: the site, the language and
 * the query string are ignored, so an address copied from a local or a former site keeps its meaning.
 */

export type EvidenceTarget = { kind: "item"; id: number } | { kind: "article"; packId: string; slug: string };

/** Stands in for the site when the address is a path alone; never requested. */
const ANY_SITE = "https://vigie.invalid";

/**
 * What an address of the site points to: an item, by its public page or its sheet in the members' area
 * (`/fr/items/12`, `/fr/app/items/12`), or an article, by its public page (`/fr/packs/<pack>/articles/<slug>`).
 * Null for anything else.
 */
export function parseEvidence(address: string): EvidenceTarget | null {
  let url: URL;
  try {
    url = new URL(address.trim(), ANY_SITE);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }
  const [locale, ...rest] = url.pathname.replace(/^\/|\/$/g, "").split("/");
  if (!LOCALES.some((candidate) => candidate === locale)) {
    return null;
  }
  const path = rest[0] === "app" && rest[1] === "items" ? rest.slice(1) : rest;
  if (path.length === 2 && path[0] === "items") {
    const id = parseItemId(path[1]);
    return id === null ? null : { kind: "item", id };
  }
  if (path.length === 4 && path[0] === "packs" && path[2] === "articles") {
    // A pack id follows the same rule as a slug.
    const packId = parseArticleSlug(path[1]);
    const slug = parseArticleSlug(path[3]);
    return packId === null || slug === null ? null : { kind: "article", packId, slug };
  }
  return null;
}

/** One key per page, whatever the language or the site of its address. */
export function evidenceKey(target: EvidenceTarget): string {
  return target.kind === "item" ? `item ${target.id}` : `article ${target.packId}/${target.slug}`;
}
