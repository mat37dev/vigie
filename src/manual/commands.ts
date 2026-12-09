import type { CommandDeps } from "@/inbox/commands";
import { listPacks } from "@/inbox/queries";
import type { ManualErrors } from "./fields";
import { parseManualItem, parseManualUrl, type RawManualInput } from "./input";
import { addManualItem, type AddManualResult } from "./queries";

export type AddManualCommandResult =
  | { status: "forbidden" }
  | { status: "invalid"; errors: ManualErrors }
  | Exclude<AddManualResult, { status: "unknown_pack" }>;

export type FillTitleResult =
  | { status: "forbidden" }
  | { status: "invalid"; errors: ManualErrors }
  | { status: "title"; title: string }
  /** The page could not be read, or has no title: the member types it. */
  | { status: "title_failed" };

/** What reading a page's title needs; `fetchPageTitle` in the app, a fake in the tests. */
export type FillTitleDeps = Pick<CommandDeps, "getUser"> & { fetchTitle: (url: string) => Promise<string | null> };

/**
 * Adds an item by hand for a signed-in member. Any member may add to any pack. The session is checked first,
 * so nothing is read for an anonymous caller; then the input, against the packs as they are now.
 */
export async function addManualCommand(
  deps: CommandDeps,
  raw: RawManualInput,
  now: Date = new Date(),
): Promise<AddManualCommandResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const packs = await listPacks(deps.db);
  const parsed = parseManualItem(
    raw,
    packs.map((pack) => ({ id: pack.id, axes: pack.config.axes.map((axis) => axis.id) })),
  );
  if (!parsed.ok) {
    return { status: "invalid", errors: parsed.errors };
  }
  const result = await addManualItem(deps.db, parsed.item, { userId: user.id, now });
  // The pack was removed between the two reads.
  return result.status === "unknown_pack" ? { status: "invalid", errors: { pack: "invalid" } } : result;
}

/**
 * Reads the title of the page at the typed address, for a signed-in member only: the request leaves from the
 * server, so an anonymous caller must not be able to make it.
 */
export async function fillTitleCommand(deps: FillTitleDeps, raw: RawManualInput): Promise<FillTitleResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const parsed = parseManualUrl(raw.url);
  if (!parsed.ok) {
    return { status: "invalid", errors: { url: parsed.code } };
  }
  const title = await deps.fetchTitle(parsed.url);
  return title ? { status: "title", title } : { status: "title_failed" };
}
