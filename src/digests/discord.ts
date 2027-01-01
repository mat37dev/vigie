import { type AnnounceOutcome, escapeDiscord, postToDiscord, type WebhookDeps } from "@/discord/webhook";
import type { DigestLang } from "./fields";

/* A short Discord message when a digest is published. The digest is published first: see `postToDiscord`. */

/** The published digest a message announces. */
export type DigestAnnouncement = {
  packId: string;
  /** The pack's name in the digest's language. */
  packName: string;
  title: string;
  lang: DigestLang;
  /** The path of the public page, which the origin completes. */
  path: string;
};

export type DiscordDeps = WebhookDeps & {
  /** The site's origin, for the absolute link to the digest. */
  origin: string;
  /** The message in the digest's language, from its escaped title, the pack's name and the link. */
  message: (lang: DigestLang, values: { title: string; pack: string; url: string }) => string | Promise<string>;
};

/** Posts the message of a published digest to the pack's webhook, if it has one. Never throws. */
export async function announceDigest(deps: DiscordDeps, digest: DigestAnnouncement): Promise<AnnounceOutcome> {
  return postToDiscord(deps, {
    packId: digest.packId,
    subject: "a digest",
    words: () =>
      deps.message(digest.lang, {
        title: escapeDiscord(digest.title),
        pack: escapeDiscord(digest.packName),
        url: `${deps.origin}${digest.path}`,
      }),
  });
}
