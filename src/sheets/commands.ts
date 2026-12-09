import type { SessionUser } from "@/auth/session";
import { type CommandDeps, type CommandInput, type CommandResult, runItemCommand } from "@/inbox/commands";
import { parseItemId } from "@/inbox/params";
import { parseSheet, type RawSheetInput, type SheetErrors, type SheetInput } from "./input";
import { editSheet, keepItem, packAxesOfItem, returnToInbox } from "./queries";

/** Raw values as submitted by the sheet form: the item id and the fields of the sheet. */
export type SheetCommandInput = { item: unknown; sheet: RawSheetInput };

/** The result of an item command, plus a refused sheet with one error code per wrong field. */
export type SheetCommandResult = CommandResult | { status: "invalid"; errors: SheetErrors };

async function runSheetCommand(
  deps: CommandDeps,
  input: SheetCommandInput,
  apply: (itemId: number, sheet: SheetInput, user: SessionUser) => Promise<boolean>,
): Promise<SheetCommandResult> {
  // Same order as the other commands: the session first, so nothing is read for an anonymous caller.
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const itemId = parseItemId(input.item);
  if (itemId === null) {
    return { status: "invalid" };
  }
  // The axis is checked against the item's own pack, so the item is read before the sheet is validated.
  const axes = await packAxesOfItem(deps.db, itemId);
  if (axes === null) {
    return { status: "unchanged", itemId };
  }
  const parsed = parseSheet(input.sheet, axes);
  if (!parsed.ok) {
    return { status: "invalid", errors: parsed.errors };
  }
  return { status: (await apply(itemId, parsed.sheet, user)) ? "done" : "unchanged", itemId };
}

/** Keeps a new item with its sheet, for a signed-in member. Any member may act on any item of any pack. */
export function keepCommand(deps: CommandDeps, input: SheetCommandInput): Promise<SheetCommandResult> {
  return runSheetCommand(deps, input, (itemId, sheet, user) => keepItem(deps.db, itemId, user.id, sheet));
}

/** Rewrites the sheet of a retained item, for a signed-in member. */
export function editSheetCommand(deps: CommandDeps, input: SheetCommandInput): Promise<SheetCommandResult> {
  return runSheetCommand(deps, input, (itemId, sheet) => editSheet(deps.db, itemId, sheet));
}

/** Puts a retained item back in the inbox, keeping its sheet, for a signed-in member. */
export function returnToInboxCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId) => returnToInbox(deps.db, itemId));
}
