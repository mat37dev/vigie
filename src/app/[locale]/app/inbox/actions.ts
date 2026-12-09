"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import {
  type CommandDeps,
  type CommandInput,
  type CommandResult,
  discardCommand,
  markReadCommand,
  markUnreadCommand,
  restoreCommand,
} from "@/inbox/commands";
import { parseLocale } from "@/inbox/params";

function deps(): CommandDeps {
  return { db: getDb(), getUser: async () => getSessionUser(await headers()) };
}

/**
 * Runs a command. On success the pages are revalidated and the action simply returns, so the page that
 * submitted it re-renders in place and keeps its scroll position. Only a caller without a session is sent away.
 */
async function finish(
  command: (deps: CommandDeps, input: CommandInput) => Promise<CommandResult>,
  formData: FormData,
): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const result = await command(deps(), { item: formData.get("item") });

  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  revalidatePath(`/${locale}/app/inbox`);
  revalidatePath(`/${locale}/app/sources`);
}

/** Discards an item of the inbox. */
export async function discard(formData: FormData): Promise<void> {
  await finish(discardCommand, formData);
}

/** Puts a discarded item back in the inbox. */
export async function restore(formData: FormData): Promise<void> {
  await finish(restoreCommand, formData);
}

/** Marks an item read for the signed-in member: sent by the read button, and when the member opens the item. */
export async function markRead(formData: FormData): Promise<void> {
  await finish(markReadCommand, formData);
}

/** Marks an item unread for the signed-in member. */
export async function markUnread(formData: FormData): Promise<void> {
  await finish(markUnreadCommand, formData);
}
