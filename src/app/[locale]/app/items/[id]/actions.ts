"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import type { CommandDeps } from "@/inbox/commands";
import { parseLocale } from "@/inbox/params";
import {
  answerReviewCommand,
  requestReviewCommand,
  type ReviewCommandResult,
  withdrawReviewCommand,
} from "@/reviews/commands";

/** The three things the review forms can do, sent as the `intent` of the button pressed. */
export type ReviewIntent = "request" | "answer" | "withdraw";

/** What a review action gives back to its form: the result, and when it failed, the note typed. */
export type ReviewActionState = ReviewCommandResult & { intent: ReviewIntent; note?: string };

function deps(): CommandDeps {
  return { db: getDb(), getUser: async () => getSessionUser(await headers()) };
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
      ? await answerReviewCommand(deps(), { item, review: formData.get("review"), note })
      : intent === "withdraw"
        ? await withdrawReviewCommand(deps(), { item, review: formData.get("review") })
        : await requestReviewCommand(deps(), { item, note });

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
