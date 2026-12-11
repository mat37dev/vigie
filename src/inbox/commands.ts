import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { parseItemId, parseMine } from "./params";
import { discardItem, INBOX_PAGE_SIZE, markRead, markShownRead, markUnread, restoreItem, undoReadBatch } from "./queries";

/** What a command needs from its environment, so it can run against a test database. */
export type CommandDeps = { db: Db; getUser: () => Promise<SessionUser | null> };

/** Raw values as submitted by a form. */
export type CommandInput = { item: unknown };

export type CommandResult =
  | { status: "forbidden" }
  | { status: "invalid" }
  /** The item changed state, or the member's read status changed. */
  | { status: "done"; itemId: number }
  /** The item was not in the state the command needs. */
  | { status: "unchanged"; itemId: number };

/** Checks the session, then the item id, then applies the change. Shared by the commands on one item. */
export async function runItemCommand(
  deps: CommandDeps,
  input: CommandInput,
  apply: (itemId: number, user: SessionUser) => Promise<boolean>,
): Promise<CommandResult> {
  // The session is checked first, by the command itself: nothing else is read for an anonymous caller.
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const itemId = parseItemId(input.item);
  if (itemId === null) {
    return { status: "invalid" };
  }
  return { status: (await apply(itemId, user)) ? "done" : "unchanged", itemId };
}

/** Discards a new item for a signed-in member. Any member may act on any item of any pack. */
export function discardCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId, user) => discardItem(deps.db, itemId, user.id));
}

/** Puts a discarded item back in the inbox for a signed-in member. */
export function restoreCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId) => restoreItem(deps.db, itemId));
}

/** Marks an item read for the signed-in member only. */
export function markReadCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId, user) => markRead(deps.db, itemId, user.id));
}

/** Marks an item unread for the signed-in member only. */
export function markUnreadCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId, user) => markUnread(deps.db, itemId, user.id));
}

/** Raw values of the "Mark these as read" form: the pack and scope of the view, and the ids of the items shown. */
export type MarkShownInput = { pack: unknown; mine: unknown; items: unknown[] };

export type BatchCommandResult =
  | { status: "forbidden" }
  | { status: "invalid" }
  /** Some items became read, or the batch was undone. */
  | { status: "done"; count: number }
  /** Nothing to change: the items were read already, or the batch is gone. */
  | { status: "unchanged" };

/** The ids of a submitted page: one to a page's worth of valid ids, each once; null for anything else. */
function parsePageItemIds(values: unknown[]): number[] | null {
  if (values.length === 0 || values.length > INBOX_PAGE_SIZE) {
    return null;
  }
  const ids = values.map(parseItemId);
  return ids.some((id) => id === null) ? null : [...new Set(ids as number[])];
}

/**
 * Marks the items of the page the member is looking at read, for them only. The session is checked first, then
 * the input; the ids sent are kept only when they belong to the pack and the view (still to triage, and the
 * member's own sources in "my sources"), so a forged form can reach nothing else.
 */
export async function markShownReadCommand(deps: CommandDeps, input: MarkShownInput): Promise<BatchCommandResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const itemIds = parsePageItemIds(input.items);
  if (typeof input.pack !== "string" || input.pack === "" || itemIds === null) {
    return { status: "invalid" };
  }
  const marked = await markShownRead(deps.db, itemIds, {
    packId: input.pack,
    userId: user.id,
    ownerHandle: parseMine(input.mine) ? user.handle : undefined,
  });
  return marked.length > 0 ? { status: "done", count: marked.length } : { status: "unchanged" };
}

/** Undoes the member's last "Mark these as read": exactly the items it marked become unread again. */
export async function undoReadBatchCommand(deps: CommandDeps, input: { batch: unknown }): Promise<BatchCommandResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  // A batch id is a serial, like an item id.
  const batchId = parseItemId(input.batch);
  if (batchId === null) {
    return { status: "invalid" };
  }
  return (await undoReadBatch(deps.db, batchId, user.id)) ? { status: "done", count: 0 } : { status: "unchanged" };
}

/** Raw values of the undo bar: what it undoes (`discard` or `read`) and the id of the item or the batch. */
export type UndoInput = { kind: unknown; id: unknown };

/**
 * Undoes what the undo bar offers: puts the discarded item back, or makes the items of the last "Mark these as
 * read" unread again. "unchanged" means there was nothing left to undo: the item changed state meanwhile
 * (restored, kept or discarded again elsewhere), or the batch was already undone.
 */
export async function undoCommand(
  deps: CommandDeps,
  input: UndoInput,
): Promise<{ status: "forbidden" | "invalid" | "done" | "unchanged" }> {
  if (input.kind === "discard") {
    const result = await restoreCommand(deps, { item: input.id });
    return { status: result.status };
  }
  if (input.kind === "read") {
    const result = await undoReadBatchCommand(deps, { batch: input.id });
    return { status: result.status };
  }
  // The session is still checked first, so an anonymous caller learns nothing about the input.
  return (await deps.getUser()) ? { status: "invalid" } : { status: "forbidden" };
}
