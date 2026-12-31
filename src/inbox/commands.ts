import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { parseDiscardId, parseItemId, parseItemIds, parseMine } from "./params";
import { parseDiscardReason } from "./reasons";
import {
  discardItem,
  discardItems,
  INBOX_PAGE_SIZE,
  listSourceUnsorted,
  markRead,
  markShownRead,
  markUnread,
  MAX_BATCH_ITEMS,
  setDiscardReason,
  undoDiscard,
  undoReadBatch,
} from "./queries";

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
  /** Some items became read or were discarded, a discard got its reason, or the batch was undone. */
  | { status: "done"; count: number }
  /** Nothing to change: the items were read or decided already, or the batch is gone. */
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

/** Raw values of a bulk discard: the pack shown, the ids joined by commas, and the source when it is about one. */
export type DiscardManyInput = { pack: unknown; items: unknown; source?: unknown };

function isName(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/**
 * Discards several items at once for a signed-in member: the ones they selected, or the ones of a source they were
 * shown the number of (`previewSourceCommand`). Only the ids sent are touched, so an item that arrived since stays
 * in the inbox, and only the ones still to triage in the pack (and the source, when there is one).
 */
export async function discardManyCommand(deps: CommandDeps, input: DiscardManyInput): Promise<BatchCommandResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const itemIds = parseItemIds(input.items, MAX_BATCH_ITEMS);
  const source = input.source ?? undefined;
  if (!isName(input.pack) || itemIds === null || (source !== undefined && !isName(source))) {
    return { status: "invalid" };
  }
  const count = await discardItems(deps.db, itemIds, { packId: input.pack, sourceId: source, userId: user.id });
  return count > 0 ? { status: "done", count } : { status: "unchanged" };
}

export type SourcePreviewResult =
  | { status: "forbidden" | "invalid" }
  /** No such source in the pack, or not one that can be discarded at once. */
  | { status: "unchanged" }
  /** The items of the source still to triage, possibly none. */
  | { status: "done"; itemIds: number[] };

/** Lists what "Discard all from this source" would discard, for the member to confirm. Changes nothing. */
export async function previewSourceCommand(
  deps: CommandDeps,
  input: { pack: unknown; source: unknown },
): Promise<SourcePreviewResult> {
  if (!(await deps.getUser())) {
    return { status: "forbidden" };
  }
  if (!isName(input.pack) || !isName(input.source)) {
    return { status: "invalid" };
  }
  const itemIds = await listSourceUnsorted(deps.db, { packId: input.pack, sourceId: input.source });
  return itemIds ? { status: "done", itemIds } : { status: "unchanged" };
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

/**
 * Says why the signed-in member made one of their discards: an empty reason takes it back. "unchanged" means there is
 * no such discard any more, or it is another member's.
 */
export async function discardReasonCommand(
  deps: CommandDeps,
  input: { id: unknown; reason: unknown },
): Promise<BatchCommandResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const discardId = parseDiscardId(input.id);
  const reason = parseDiscardReason(input.reason);
  if (discardId === null || reason === undefined) {
    return { status: "invalid" };
  }
  const count = await setDiscardReason(deps.db, discardId, user.id, reason);
  return count > 0 ? { status: "done", count } : { status: "unchanged" };
}

/** Raw values of the undo bar: what it undoes (`discard` or `read`) and the id of the discard or the batch. */
export type UndoInput = { kind: unknown; id: unknown };

/**
 * Undoes what the undo bar offers: puts back every item of the member's discard, or makes the items of the last
 * "Mark these as read" unread again. "unchanged" means there was nothing left to undo: the items changed state
 * meanwhile (restored, kept or discarded again elsewhere), or the batch was already undone.
 */
export async function undoCommand(
  deps: CommandDeps,
  input: UndoInput,
): Promise<{ status: "forbidden" | "invalid" | "done" | "unchanged" }> {
  if (input.kind === "discard") {
    const user = await deps.getUser();
    if (!user) {
      return { status: "forbidden" };
    }
    const discardId = parseDiscardId(input.id);
    if (discardId === null) {
      return { status: "invalid" };
    }
    return { status: (await undoDiscard(deps.db, discardId, user.id)) > 0 ? "done" : "unchanged" };
  }
  if (input.kind === "read") {
    const result = await undoReadBatchCommand(deps, { batch: input.id });
    return { status: result.status };
  }
  // The session is still checked first, so an anonymous caller learns nothing about the input.
  return (await deps.getUser()) ? { status: "invalid" } : { status: "forbidden" };
}
