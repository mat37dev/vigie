"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, loginPath } from "@/auth/session";
import { getDb } from "@/db/client";
import { type CommandDeps, type CommandResult, discardCommand, restoreCommand } from "@/inbox/commands";
import { inboxPath, parseLocale, parseMine, parsePage } from "@/inbox/params";

function deps(): CommandDeps {
  return { db: getDb(), getUser: async () => getSessionUser(await headers()) };
}

/** Runs a command, then sends the member back to the view they came from. */
async function finish(
  command: (deps: CommandDeps, input: { item: unknown; pack: unknown }) => Promise<CommandResult>,
  formData: FormData,
  withUndo: boolean,
): Promise<never> {
  const locale = parseLocale(formData.get("locale"));
  const result = await command(deps(), { item: formData.get("item"), pack: formData.get("pack") });

  if (result.status === "forbidden") {
    redirect(loginPath(locale));
  }

  const inbox = inboxPath(locale);
  if (result.status === "invalid") {
    redirect(inbox);
  }

  revalidatePath(inbox);
  redirect(
    inboxPath(locale, {
      pack: result.packId,
      page: parsePage(formData.get("page")),
      mine: parseMine(formData.get("mine")),
      undo: withUndo && result.status === "done" ? result.itemId : undefined,
    }),
  );
}

/** Discards an item of the inbox; the page then offers an undo for it. */
export async function discard(formData: FormData): Promise<void> {
  await finish(discardCommand, formData, true);
}

/** Puts a discarded item back in the inbox. */
export async function restore(formData: FormData): Promise<void> {
  await finish(restoreCommand, formData, false);
}
