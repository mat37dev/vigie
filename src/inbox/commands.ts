import { eq } from "drizzle-orm";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { packs } from "@/db/schema";
import { parseItemId } from "./params";
import { discardItem, restoreItem } from "./queries";

/** What a command needs from its environment, so it can run against a test database. */
export type CommandDeps = { db: Db; getUser: () => Promise<SessionUser | null> };

/** Raw values as submitted by a form. */
export type CommandInput = { item: unknown; pack: unknown };

export type CommandResult =
  | { status: "forbidden" }
  | { status: "invalid" }
  | { status: "done" | "unchanged"; itemId: number; packId: string };

type Parsed = { itemId: number; packId: string };

async function parse(db: Db, input: CommandInput): Promise<Parsed | null> {
  const itemId = parseItemId(input.item);
  if (itemId === null || typeof input.pack !== "string" || input.pack === "") {
    return null;
  }
  const [pack] = await db.select({ id: packs.id }).from(packs).where(eq(packs.id, input.pack)).limit(1);
  return pack ? { itemId, packId: pack.id } : null;
}

async function run(
  deps: CommandDeps,
  input: CommandInput,
  apply: (parsed: Parsed, user: SessionUser) => Promise<boolean>,
): Promise<CommandResult> {
  // The session is checked first, by the command itself: nothing else is read for an anonymous caller.
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const parsed = await parse(deps.db, input);
  if (!parsed) {
    return { status: "invalid" };
  }
  const changed = await apply(parsed, user);
  return { status: changed ? "done" : "unchanged", ...parsed };
}

/** Discards a new item for a signed-in member. Any member may act on any item of any pack. */
export function discardCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return run(deps, input, ({ itemId }, user) => discardItem(deps.db, itemId, user.id));
}

/** Puts a discarded item back in the inbox for a signed-in member. */
export function restoreCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return run(deps, input, ({ itemId }) => restoreItem(deps.db, itemId));
}
