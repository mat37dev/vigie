import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items } from "@/db/schema";
import { type AnnounceOutcome, escapeDiscord, postToDiscord, type WebhookDeps } from "@/discord/webhook";
import { sheetPath } from "@/sheets/paths";

/*
 * A short Discord message when a member asks for a review, and when another one has done it. The channel is not
 * the member area: the message holds the item's title, the member's name and the link to the sheet, which asks to
 * sign in. The notes of the review and the excerpt of the item never leave the member area.
 */

/** What a member just did: asked for a review of an item's sheet, or did one. */
export type ReviewEvent = { kind: "requested" | "answered"; itemId: number; memberName: string };

/** An event to announce, in the language the member uses the site in, which the link opens too. */
export type ReviewNotice = ReviewEvent & { locale: string };

export type ReviewDiscordDeps = WebhookDeps & {
  db: Db;
  /** The site's origin, for the absolute link to the sheet. */
  origin: string;
  /** The message in a language, from the escaped name and title, and the link. */
  message: (
    locale: string,
    kind: ReviewEvent["kind"],
    values: { name: string; title: string; url: string },
  ) => string | Promise<string>;
};

/** Posts the message of a review to the webhook of the item's pack, if it has one. Never throws. */
export async function announceReview(deps: ReviewDiscordDeps, notice: ReviewNotice): Promise<AnnounceOutcome> {
  let item: { packId: string; title: string } | undefined;
  try {
    [item] = await deps.db
      .select({ packId: items.packId, title: items.title })
      .from(items)
      .where(eq(items.id, notice.itemId));
  } catch {
    // The error may quote the query or the address of the database: it stays out of the logs.
    deps.log("[discord] the message for a review could not be prepared: the item was not read");
    return "failed";
  }
  if (!item) {
    return "off";
  }
  const { packId, title } = item;
  return postToDiscord(deps, {
    packId,
    subject: "a review",
    words: () =>
      deps.message(notice.locale, notice.kind, {
        name: escapeDiscord(notice.memberName),
        title: escapeDiscord(title),
        url: `${deps.origin}${sheetPath(notice.locale, notice.itemId)}`,
      }),
    // The link leads to the login page: nothing to preview. And a title may hold an address.
    previews: false,
  });
}
