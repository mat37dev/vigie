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
  discardManyCommand,
  discardReasonCommand,
  markReadCommand,
  markShownReadCommand,
  markUnreadCommand,
  previewSourceCommand,
  undoCommand,
} from "@/inbox/commands";
import { parseLocale } from "@/inbox/params";
import type { UndoResult } from "@/inbox/undo";
import { changePublicPages } from "@/public/expire";
import {
  editSheetCommand,
  keepCommand,
  returnToInboxCommand,
  type SheetCommandInput,
  type SheetCommandResult,
} from "@/sheets/commands";
import { type SheetFormValues, sheetFormFromData } from "@/sheets/form";
import { readSheetForm } from "@/sheets/input";
import { safeReturnTo } from "@/sheets/paths";

/** What a sheet action gives back to its form: the result, and on failure the values the member typed. */
export type SheetActionState = SheetCommandResult & { values?: SheetFormValues };

function deps(): CommandDeps {
  return { db: getDb(), getUser: async () => getSessionUser(await headers()) };
}

/**
 * Sends a caller without a session to the login page; otherwise revalidates the private pages an item appears on. The
 * public ones have a cache of their own: an action that changes them wraps its command in `changePublicPages`.
 */
function settle(result: { status: string }, locale: string): void {
  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }
  revalidatePath(`/${locale}/app/inbox`);
  revalidatePath(`/${locale}/app/retained`);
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
 * After a change that takes the item off the page, a form that sends a `returnTo` goes back there (to the
 * inbox when the value is not a safe path of the private area). The redirect is made on the server, so the
 * form needs no navigation code of its own.
 */
function goBack(result: { status: string }, formData: FormData, locale: string): void {
  if (result.status === "done" && formData.has("returnTo")) {
    redirect(safeReturnTo(formData.get("returnTo"), locale));
  }
}

/**
 * Runs a sheet command. A saved sheet goes back to the form's `returnTo`, when it sends one; otherwise the
 * result is returned, with the submitted values when the sheet was not saved, so the form can show the
 * error codes next to the fields without losing what was typed. Shaped for `useActionState`: the previous
 * state is not needed.
 */
async function finishSheet(
  command: (deps: CommandDeps, input: SheetCommandInput) => Promise<SheetCommandResult>,
  formData: FormData,
): Promise<SheetActionState> {
  const locale = parseLocale(formData.get("locale"));
  const input = { item: formData.get("item"), sheet: readSheetForm(formData) };
  const result = await changePublicPages(() => command(deps(), input));
  settle(result, locale);
  goBack(result, formData, locale);
  return result.status === "done" ? result : { ...result, values: sheetFormFromData(formData) };
}

/** Discards an item of the inbox: it leaves the official feed, if it was there. */
export async function discard(formData: FormData): Promise<void> {
  await finish((deps, input) => changePublicPages(() => discardCommand(deps, input)), formData);
}

/** Discards the items a form lists: the selection, or the items of a source the member was shown the number of. */
export async function discardMany(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const input = { pack: formData.get("pack"), items: formData.get("items"), source: formData.get("source") };
  settle(await changePublicPages(() => discardManyCommand(deps(), input)), locale);
}

/** Says why the member made their last discard, from the undo bar; an empty reason takes it back. */
export async function giveReason(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  settle(await discardReasonCommand(deps(), { id: formData.get("id"), reason: formData.get("reason") }), locale);
}

/** The items of a source still to triage, for the member to confirm that they go. */
export type SourcePreview = { itemIds: number[] };

/** Asks what "Discard all from this source" would discard. Changes nothing. Shaped for `useActionState`. */
export async function previewSource(_previous: SourcePreview | null, formData: FormData): Promise<SourcePreview> {
  const result = await previewSourceCommand(deps(), { pack: formData.get("pack"), source: formData.get("source") });
  if (result.status === "forbidden") {
    redirect(loginPath(parseLocale(formData.get("locale"))));
  }
  return { itemIds: result.status === "done" ? result.itemIds : [] };
}

/** Marks an item read for the signed-in member: sent by the read button, and when the member opens the item. */
export async function markRead(formData: FormData): Promise<void> {
  await finish(markReadCommand, formData);
}

/** Marks an item unread for the signed-in member. */
export async function markUnread(formData: FormData): Promise<void> {
  await finish(markUnreadCommand, formData);
}

/** Marks the items of the page shown read for the signed-in member, with an undo. */
export async function markShownRead(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const input = { pack: formData.get("pack"), mine: formData.get("mine"), items: formData.getAll("item") };
  settle(await markShownReadCommand(deps(), input), locale);
}

/**
 * Undoes what the undo bar offers: the last discard, or the last "Mark these as read". Shaped for
 * `useActionState`: the bar learns whether the undo was done or found nothing left to undo, keyed by the
 * action it offered.
 */
export async function undo(_previous: UndoResult | null, formData: FormData): Promise<UndoResult> {
  const locale = parseLocale(formData.get("locale"));
  const input = { kind: formData.get("kind"), id: formData.get("id") };
  const result = await changePublicPages(() => undoCommand(deps(), input));
  settle(result, locale);
  const key = formData.get("key");
  return { status: result.status === "done" ? "done" : "stale", key: typeof key === "string" ? key : "" };
}

/** Keeps a new item with its qualification sheet. */
export async function keep(_previous: SheetActionState | null, formData: FormData): Promise<SheetActionState> {
  return finishSheet(keepCommand, formData);
}

/** Rewrites the qualification sheet of a retained item. */
export async function updateSheet(_previous: SheetActionState | null, formData: FormData): Promise<SheetActionState> {
  return finishSheet(editSheetCommand, formData);
}

/** Puts a retained item back in the inbox; its sheet is kept. Goes back to the form's `returnTo`, if any. */
export async function returnToInbox(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get("locale"));
  const result = await changePublicPages(() => returnToInboxCommand(deps(), { item: formData.get("item") }));
  settle(result, locale);
  goBack(result, formData, locale);
}
