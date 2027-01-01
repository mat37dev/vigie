import { type Conflict, type Editor, parseBase } from "@/drafts/conflict";
import { type CommandDeps, type CommandInput, type CommandResult, runItemCommand } from "@/inbox/commands";
import { parseItemId } from "@/inbox/params";
import type { SheetFormValues } from "./form";
import { parseSheet, type RawSheetInput, type SheetErrors, type SheetInput } from "./input";
import { editSheet, keepItem, packAxesOfItem, returnToInbox, type SheetChange } from "./queries";

/**
 * Raw values as submitted by the sheet form: the item id, the version of the sheet the form started from, and the
 * fields of the sheet.
 */
export type SheetCommandInput = { item: unknown; base?: unknown; sheet: RawSheetInput };

/**
 * The result of an item command, plus a refused sheet with one error code per wrong field, and one refused because
 * another member saved the sheet since the version the form started from.
 */
export type SheetCommandResult =
  | CommandResult
  | { status: "invalid"; errors: SheetErrors }
  | { status: "conflict"; itemId: number; conflict: Conflict<SheetFormValues> };

async function runSheetCommand(
  deps: CommandDeps,
  input: SheetCommandInput,
  apply: (itemId: number, sheet: SheetInput, editor: Editor) => Promise<SheetChange>,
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
  const change = await apply(itemId, parsed.sheet, { userId: user.id, base: parseBase(input.base) });
  return typeof change === "boolean" ? { status: change ? "done" : "unchanged", itemId } : { status: "conflict", itemId, conflict: change };
}

/** Keeps a new item with its sheet, for a signed-in member. Any member may act on any item of any pack. */
export function keepCommand(deps: CommandDeps, input: SheetCommandInput): Promise<SheetCommandResult> {
  return runSheetCommand(deps, input, (itemId, sheet, editor) => keepItem(deps.db, itemId, sheet, editor));
}

/** Rewrites the sheet of a retained item, for a signed-in member. */
export function editSheetCommand(deps: CommandDeps, input: SheetCommandInput): Promise<SheetCommandResult> {
  return runSheetCommand(deps, input, (itemId, sheet, editor) => editSheet(deps.db, itemId, sheet, editor));
}

/** Puts a retained item back in the inbox, keeping its sheet, for a signed-in member. */
export function returnToInboxCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId) => returnToInbox(deps.db, itemId));
}
