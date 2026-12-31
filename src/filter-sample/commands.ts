import { type CommandDeps, type CommandInput, type CommandResult, runItemCommand } from "@/inbox/commands";
import { parseWeek } from "@/digests/week";
import { rescueItem, reviewSample } from "./queries";

/** Rescues an item of a sample for a signed-in member. Any member may act on any item of any pack. */
export function rescueCommand(deps: CommandDeps, input: CommandInput): Promise<CommandResult> {
  return runItemCommand(deps, input, (itemId, user) => rescueItem(deps.db, itemId, user.id));
}

/** Raw values of the "reviewed" form: the pack and the week of the sample the member has before them. */
export type ReviewSampleInput = { pack: unknown; week: unknown };

/**
 * Marks a sample reviewed for a signed-in member. The week comes from the page, not from today: on a page left open
 * over Sunday, the member looked at the sample of last week. "unchanged" means it was reviewed already, or that there
 * is no such sample.
 */
export async function reviewSampleCommand(
  deps: CommandDeps,
  input: ReviewSampleInput,
): Promise<{ status: "forbidden" | "invalid" | "done" | "unchanged" }> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const week = parseWeek(input.week);
  if (typeof input.pack !== "string" || input.pack === "" || week === null) {
    return { status: "invalid" };
  }
  return { status: (await reviewSample(deps.db, { packId: input.pack, week, userId: user.id })) ? "done" : "unchanged" };
}
