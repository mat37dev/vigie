import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { parseItemId } from "./params";
import { discardItem, markRead, markUnread, restoreItem } from "./queries";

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
