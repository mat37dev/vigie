import type { CommandDeps } from "@/inbox/commands";
import { localized } from "@/inbox/format";
import { parseItemId } from "@/inbox/params";
import { parsePackId, publicItemPath } from "@/public/params";
import { getPublicPack } from "@/public/queries";
import type { DigestErrors, DigestLang } from "./fields";
import { parseDigest, parseDigestLang, type RawDigestInput } from "./input";
import { groupByAxis, prefillBody, prefillItemIds, type PrefillTexts } from "./prefill";
import { createDigest, type DigestOutcome, findDigest, listWeekItems, saveDigest } from "./queries";
import { currentWeek, weekBounds } from "./week";

/** The texts a new draft is written with, in its language: its title and the line shown when nothing was kept. */
export type DraftTexts = PrefillTexts & { title: string };

export type StartDigestDeps = CommandDeps & {
  /** The texts of a draft for a pack name and a week, in the draft's language. */
  draftTexts: (lang: DigestLang, packName: string, week: string) => Promise<DraftTexts>;
  /** The site's origin, for the absolute links of the body to the items' public pages. */
  origin: string;
  now: () => Date;
};

export type StartDigestResult =
  | { status: "forbidden" }
  | { status: "invalid" }
  /** A new draft was created, or the week already had a digest in that language: either way, the one to open. */
  | { status: "done"; digestId: number; created: boolean };

/**
 * Starts the digest of the current week (Paris time) for a pack and a language, for a signed-in member. The
 * draft is prefilled with the items kept during the week, grouped by axis. A week has one digest per language:
 * when it exists, it is returned instead.
 */
export async function startDigestCommand(
  deps: StartDigestDeps,
  input: { pack: unknown; lang: unknown },
): Promise<StartDigestResult> {
  // The session first, like every command: nothing is read for an anonymous caller.
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const packId = parsePackId(input.pack);
  const lang = parseDigestLang(input.lang);
  if (packId === null || lang === null) {
    return { status: "invalid" };
  }
  const pack = await getPublicPack(deps.db, packId);
  if (!pack) {
    return { status: "invalid" };
  }
  const now = deps.now();
  const week = currentWeek(now);
  const existing = await findDigest(deps.db, pack.id, week, lang);
  if (existing !== null) {
    return { status: "done", digestId: existing, created: false };
  }

  const groups = groupByAxis(await listWeekItems(deps.db, pack.id, weekBounds(week)), pack.config.axes);
  const axisNames = new Map(pack.config.axes.map((axis) => [axis.id, localized(axis.name, lang)]));
  const texts = await deps.draftTexts(lang, localized(pack.config.name, lang), week);
  const body = prefillBody(groups, {
    axisName: (axis) => axisNames.get(axis) ?? axis,
    itemUrl: (id) => `${deps.origin}${publicItemPath(lang, id)}`,
    texts,
  });
  const digestId = await createDigest(
    deps.db,
    { packId: pack.id, week, lang, title: texts.title, body, authorId: user.id, itemIds: prefillItemIds(groups) },
    now,
  );
  if (digestId !== null) {
    return { status: "done", digestId, created: true };
  }
  // Another member started it a moment ago: open theirs.
  const raced = await findDigest(deps.db, pack.id, week, lang);
  return raced === null ? { status: "invalid" } : { status: "done", digestId: raced, created: false };
}

export type SaveDigestDeps = CommandDeps & { now: () => Date };

export type SaveDigestResult =
  | { status: "forbidden" }
  | { status: "invalid"; errors?: DigestErrors }
  | { status: "missing" }
  | { status: "unchanged"; digestId: number }
  | { status: "done"; digestId: number; outcome: DigestOutcome };

/**
 * Saves a digest for a signed-in member, and publishes it with `publish`. Any member may edit any digest.
 * The form may reorder or remove the cited items, not add any.
 */
export async function saveDigestCommand(
  deps: SaveDigestDeps,
  input: { digest: unknown; publish: boolean; fields: RawDigestInput },
): Promise<SaveDigestResult> {
  const user = await deps.getUser();
  if (!user) {
    return { status: "forbidden" };
  }
  const digestId = parseItemId(input.digest);
  if (digestId === null) {
    return { status: "invalid" };
  }
  const parsed = parseDigest(input.fields, input.publish);
  if (!parsed.ok) {
    return { status: "invalid", errors: parsed.errors };
  }
  const result = await saveDigest(deps.db, digestId, parsed.digest, input.publish, deps.now());
  switch (result.status) {
    case "done":
      return { status: "done", digestId, outcome: result.outcome };
    case "unchanged":
      return { status: "unchanged", digestId };
    case "missing":
      return { status: "missing" };
    case "unknown_items":
      return { status: "invalid", errors: { items: "invalid" } };
    case "taken":
      return { status: "invalid", errors: { lang: "taken" } };
  }
}
