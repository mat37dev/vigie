import type { AnnounceOutcome } from "@/discord/webhook";
import { type Conflict, parseBase } from "@/drafts/conflict";
import type { CommandDeps } from "@/inbox/commands";
import { localized } from "@/inbox/format";
import { parseItemId } from "@/inbox/params";
import { parsePackId, publicItemPath } from "@/public/params";
import { getPublicPack } from "@/public/queries";
import type { DigestAnnouncement } from "./discord";
import type { DigestErrors, DigestLang } from "./fields";
import type { DigestFormValues } from "./form";
import { parseDigest, parseDigestLang, type RawDigestInput } from "./input";
import { groupByAxis, prefillBody, prefillItemIds, type PrefillTexts } from "./prefill";
import { publicDigestPath } from "./paths";
import { createDigest, type DigestOutcome, findDigest, getDigest, listWeekItems, saveDigest } from "./queries";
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

export type SaveDigestDeps = CommandDeps & {
  now: () => Date;
  /** Tells the pack's Discord that a digest was just published; called once it is, never for a correction. */
  announce?: (digest: DigestAnnouncement) => Promise<AnnounceOutcome>;
};

export type SaveDigestResult =
  | { status: "forbidden" }
  | { status: "invalid"; errors?: DigestErrors }
  | { status: "missing" }
  /** Refused: another member saved the digest since the version the form started from. */
  | { status: "conflict"; digestId: number; conflict: Conflict<DigestFormValues> }
  | { status: "unchanged"; digestId: number; version: string }
  /** `discord` says, for a digest just published, whether its Discord message went out. */
  | { status: "done"; digestId: number; outcome: DigestOutcome; version: string; discord?: AnnounceOutcome };

/**
 * Saves a digest for a signed-in member, and publishes it with `publish`. Any member may edit any digest.
 * `base` is the version their text started from; `replaces` says that the member was shown the version of another one
 * and replaces it. The form may reorder or remove the cited items, not add any.
 */
export async function saveDigestCommand(
  deps: SaveDigestDeps,
  input: { digest: unknown; base?: unknown; replaces?: boolean; publish: boolean; fields: RawDigestInput },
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
  const editor = { userId: user.id, base: parseBase(input.base), replaces: input.replaces };
  const result = await saveDigest(deps.db, digestId, parsed.digest, input.publish, deps.now(), editor);
  switch (result.status) {
    case "done":
      if (result.outcome === "published" && deps.announce) {
        // The digest is published and committed: the message comes after, so its failure cannot undo it.
        return { ...result, digestId, discord: await announcePublished(deps, digestId, deps.announce) };
      }
      return { ...result, digestId };
    case "unchanged":
    case "conflict":
      return { ...result, digestId };
    case "missing":
      return { status: "missing" };
    case "unknown_items":
      return { status: "invalid", errors: { items: "invalid" } };
    case "taken":
      return { status: "invalid", errors: { lang: "taken" } };
  }
}

/** Announces a digest that was just published, from what is saved; `off` if it vanished meanwhile. */
async function announcePublished(
  deps: CommandDeps,
  digestId: number,
  announce: (digest: DigestAnnouncement) => Promise<AnnounceOutcome>,
): Promise<AnnounceOutcome> {
  const digest = await getDigest(deps.db, digestId);
  if (!digest) {
    return "off";
  }
  return announce({
    packId: digest.pack.id,
    packName: localized(digest.pack.config.name, digest.lang),
    title: digest.title,
    lang: digest.lang,
    // The page in the digest's own language, the one its readers on that server read.
    path: publicDigestPath(digest.lang, digest.pack.id, digest.week, digest.lang),
  });
}
