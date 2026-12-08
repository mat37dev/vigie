import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { parseItemId } from "./params";
import { discardItemInPack, restoreItemInPack } from "./queries";

/** What a command needs from its environment, so it can run against a test database. */
export type CommandDeps = { db: Db; getUser: () => Promise<SessionUser | null> };

/** Raw values as submitted by a form. */
export type CommandInput = { item: unknown };

export type CommandResult =
  | { status: "forbidden" }
  | { status: "invalid" }
  /** The item changed state; `packId` is the pack stored on the item itself. */
  | { status: "done"; itemId: number; packId: string }
  /** The item was not in the state the command needs. */
  | { status: "unchanged"; itemId: number };

async function run(
  deps: CommandDeps,
  input: CommandInput,
  apply: (itemId: number, user: SessionUser) => Promise<{ packId: string } | null>,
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
  const changed = await apply(itemId, user);
  return changed ? { status: "done", itemId, packId: changed.packId } : { status: "unchanged", itemId };
}

/** Discards a new item for a signed-in member. Any member may act on any item of any pack. */
export function discardCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return run(deps, input, (itemId, user) => discardItemInPack(deps.db, itemId, user.id));
}

/** Puts a discarded item back in the inbox for a signed-in member. */
export function restoreCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return run(deps, input, (itemId) => restoreItemInPack(deps.db, itemId));
}
