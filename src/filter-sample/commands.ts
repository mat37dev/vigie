import { type CommandDeps, type CommandInput, type CommandResult, runItemCommand } from "@/inbox/commands";
import { rescueItem } from "./queries";

/** Rescues an item of a sample for a signed-in member. Any member may act on any item of any pack. */
export function rescueCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId, user) => rescueItem(deps.db, itemId, user.id));
}
