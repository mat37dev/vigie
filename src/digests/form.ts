import { versionOf } from "@/drafts/version";

/* What the digest form shows, for the browser and the server alike. */

export type DigestFormValues = { title: string; body: string; lang: string; items: string[] };

/** The form filled from a digest as it is stored. */
export function digestFormOf(digest: { title: string; body: string; lang: string; itemIds: readonly number[] }): DigestFormValues {
  const { title, body, lang, itemIds } = digest;
  return { title, body, lang, items: itemIds.map(String) };
}

/** The version of a stored digest, the one its form starts from. */
export function digestVersion(digest: Parameters<typeof digestFormOf>[0], published: boolean): string {
  return versionOf(digestFormOf(digest), published);
}
