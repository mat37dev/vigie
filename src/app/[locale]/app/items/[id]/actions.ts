"use server";

import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import { parseLocale } from "@/inbox/params";
import { siteOrigin } from "@/public/metadata";
import {
  answerReviewCommand,
  requestReviewCommand,
  type ReviewCommandResult,
  type ReviewDeps,
  withdrawReviewCommand,
} from "@/reviews/commands";
import { announceReview, type ReviewNotice } from "@/reviews/discord";

/** The three things the review forms can do, sent as the `intent` of the button pressed. */
export type ReviewIntent = "request" | "answer" | "withdraw";

/** What a review action gives back to its form: the result, and when it failed, the note typed. */
export type ReviewActionState = ReviewCommandResult & { intent: ReviewIntent; note?: string };

/** Posts the Discord message of a review, with the webhooks of the environment and the texts of the site. */
async function announce(notice: ReviewNotice): Promise<void> {
  await announceReview(
    {
      db: getDb(),
      env: process.env,
      fetch,
      log: (line) => console.error(line),
      origin: siteOrigin(),
      message: async (locale, kind, values) =>
        (await getTranslations({ locale, namespace: "ReviewNotice" }))(kind, values),
    },
    notice,
  );
}

function deps(locale: string): ReviewDeps {
  return {
    db: getDb(),
    getUser: async () => getSessionUser(await headers()),
    // After the response: the member never waits for Discord, however slow it is.
    announce: (event) => after(() => announce({ ...event, locale })),
  };
}

function intentOf(value: FormDataEntryValue | null): ReviewIntent {
  return value === "answer" || value === "withdraw" ? value : "request";
}

/**
 * The action of the review forms of a sheet. The member stays on the page: on success, the sheet page, the
 * Retained page and the header count are revalidated and the page re-renders with the new state. A caller
 * without a session goes to the login page. Shaped for `useActionState`: the previous state is not needed.
 */
export async function review(_previous: ReviewActionState | null, formData: FormData): Promise<ReviewActionState> {
  const locale = parseLocale(formData.get("locale"));
  const intent = intentOf(formData.get("intent"));
  const item = formData.get("item");
  const note = formData.get("note");

  const result =
    intent === "answer"
      ? await answerReviewCommand(deps(locale), { item, review: formData.get("review"), note })
      : intent === "withdraw"
        ? await withdrawReviewCommand(deps(locale), { item, review: formData.get("review") })
        : await requestReviewCommand(deps(locale), { item, note });

  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  if ("itemId" in result) {
    revalidatePath(`/${locale}/app/items/${result.itemId}`);
  }
  revalidatePath(`/${locale}/app/retained`);
  // The header of every private page shows how many sheets wait for a review.
  revalidatePath(`/${locale}/app`, "layout");

  return result.status === "done"
    ? { ...result, intent }
    : { ...result, intent, note: typeof note === "string" ? note : undefined };
}
