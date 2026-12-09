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
import {
  editSheetCommand,
  keepCommand,
  returnToInboxCommand,
  type SheetCommandInput,
  type SheetCommandResult,
} from "@/sheets/commands";
import { readSheetForm } from "@/sheets/input";

function deps(): CommandDeps {
  return { db: getDb(), getUser: async () => getSessionUser(await headers()) };
}

/** Sends a caller without a session to the login page; otherwise revalidates the pages an item appears on. */
function settle(result: { status: string }, locale: string): void {
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  revalidatePath(`/${locale}/app/inbox`);
  revalidatePath(`/${locale}/app/sources`);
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
  settle(await command(deps(), { item: formData.get("item") }), locale);
}

/**
 * Runs a sheet command and returns its result, so the form can show the error codes next to the fields.
 * Shaped for `useActionState`: the previous result is not needed.
 */
async function finishSheet(
  command: (deps: CommandDeps, input: SheetCommandInput) => Promise<SheetCommandResult>,
  formData: FormData,
): Promise<SheetCommandResult> {
  const locale = parseLocale(formData.get("locale"));
  const result = await command(deps(), { item: formData.get("item"), sheet: readSheetForm(formData) });
  settle(result, locale);
  return result;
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

/** Keeps a new item with its qualification sheet. */
export async function keep(_previous: SheetCommandResult | null, formData: FormData): Promise<SheetCommandResult> {
  return finishSheet(keepCommand, formData);
}

/** Rewrites the qualification sheet of a retained item. */
export async function updateSheet(
  _previous: SheetCommandResult | null,
  formData: FormData,
): Promise<SheetCommandResult> {
  return finishSheet(editSheetCommand, formData);
}

/** Puts a retained item back in the inbox; its sheet is kept. */
export async function returnToInbox(formData: FormData): Promise<void> {
  await finish(returnToInboxCommand, formData);
}
