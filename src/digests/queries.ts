import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { digestItems, digests, items, itemSheets, packs, type SheetLang } from "@/db/schema";
import { type Conflict, describeConflict, type Editor, overwrites } from "@/drafts/conflict";
import type { PackConfig } from "@/packs/schema";
import type { DigestLang, DigestState } from "./fields";
import { digestFormOf, type DigestFormValues, digestVersion } from "./form";
import type { PrefillItem } from "./prefill";

/*
 * Digests are read in two places. The private pages see every digest, drafts included. The public pages see
 * published digests only, and of the items they cite only those still retained, with the columns a public
 * page may show: never the author, never an excerpt.
 */

export const PUBLIC_DIGESTS_PAGE_SIZE = 20;

/** The items of a pack kept between `start` (included) and `end` (excluded), with a sheet, in the order they were kept. */
export async function listWeekItems(db: Db, packId: string, { start, end }: { start: Date; end: Date }): Promise<PrefillItem[]> {
  return db
    .select({
      id: items.id,
      title: items.title,
      axis: itemSheets.axis,
      summary: itemSheets.summary,
      decidedAt: items.decidedAt,
    })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(
      and(eq(items.packId, packId), eq(items.state, "retained"), gte(items.decidedAt, start), lt(items.decidedAt, end)),
    )
    .orderBy(asc(items.decidedAt), asc(items.id));
}

/** The id of the digest of a pack for a week and a language; null when there is none yet. */
export async function findDigest(db: Db, packId: string, week: string, lang: DigestLang): Promise<number | null> {
  const [row] = await db
    .select({ id: digests.id })
    .from(digests)
    .where(and(eq(digests.packId, packId), eq(digests.week, week), eq(digests.lang, lang)));
  return row?.id ?? null;
}

export type NewDigest = {
  packId: string;
  week: string;
  lang: DigestLang;
  title: string;
  body: string;
  authorId: string;
  itemIds: number[];
};

/**
 * Creates a draft with its cited items, in one transaction. Returns its id, or null when the pack already has a
 * digest for that week and language (two members starting it at the same time): the caller opens that one.
 */
export async function createDigest(db: Db, digest: NewDigest, now: Date): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(digests)
      .values({
        packId: digest.packId,
        week: digest.week,
        lang: digest.lang,
        title: digest.title,
        body: digest.body,
        authorId: digest.authorId,
        updatedBy: digest.authorId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: [digests.packId, digests.week, digests.lang] })
      .returning({ id: digests.id });
    if (!row) {
      return null;
    }
    if (digest.itemIds.length > 0) {
      await tx
        .insert(digestItems)
        .values(digest.itemIds.map((itemId, position) => ({ digestId: row.id, itemId, position })));
    }
    return row.id;
  });
}

/** A digest as the private list shows it. */
export type DigestSummary = {
  id: number;
  week: string;
  title: string;
  lang: DigestLang;
  state: DigestState;
  updatedAt: Date;
  publishedAt: Date | null;
  correctedAt: Date | null;
  itemCount: number;
};

/** Every digest of a pack, drafts included, the latest week first. */
export async function listPackDigests(db: Db, packId: string): Promise<DigestSummary[]> {
  return db
    .select({
      id: digests.id,
      week: digests.week,
      title: digests.title,
      lang: digests.lang,
      state: digests.state,
      updatedAt: digests.updatedAt,
      publishedAt: digests.publishedAt,
      correctedAt: digests.correctedAt,
      itemCount: sql<number>`count(${digestItems.itemId})::int`,
    })
    .from(digests)
    .leftJoin(digestItems, eq(digestItems.digestId, digests.id))
    .where(eq(digests.packId, packId))
    .groupBy(digests.id)
    .orderBy(desc(digests.week), asc(digests.lang), desc(digests.id));
}

/** An item a digest cites, as the edit form lists it. */
export type CitedItem = {
  id: number;
  title: string;
  axis: string | null;
  summary: string | null;
  /** Whether the item is still retained, so its public page exists. */
  retained: boolean;
};

/** A digest with everything its edit page needs. */
export type DigestDetails = {
  id: number;
  pack: { id: string; config: PackConfig };
  week: string;
  title: string;
  body: string;
  lang: DigestLang;
  state: DigestState;
  publishedAt: Date | null;
  correctedAt: Date | null;
  items: CitedItem[];
};

/** The items a digest cites, in its order. */
async function listCitedItems(db: Db, digestId: number): Promise<CitedItem[]> {
  const rows = await db
    .select({
      id: items.id,
      title: items.title,
      state: items.state,
      axis: itemSheets.axis,
      summary: itemSheets.summary,
    })
    .from(digestItems)
    .innerJoin(items, eq(items.id, digestItems.itemId))
    .leftJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(eq(digestItems.digestId, digestId))
    .orderBy(asc(digestItems.position), asc(items.id));
  return rows.map(({ state, ...row }) => ({ ...row, retained: state === "retained" && row.summary !== null }));
}

/** A digest, draft or published, with its pack and cited items; null when it does not exist. */
export async function getDigest(db: Db, digestId: number): Promise<DigestDetails | null> {
  const [row] = await db
    .select({
      id: digests.id,
      packId: packs.id,
      packConfig: packs.config,
      week: digests.week,
      title: digests.title,
      body: digests.body,
      lang: digests.lang,
      state: digests.state,
      publishedAt: digests.publishedAt,
      correctedAt: digests.correctedAt,
    })
    .from(digests)
    .innerJoin(packs, eq(packs.id, digests.packId))
    .where(eq(digests.id, digestId));
  if (!row) {
    return null;
  }
  const { packId, packConfig, ...rest } = row;
  return { ...rest, pack: { id: packId, config: packConfig }, items: await listCitedItems(db, digestId) };
}

/** Whether every one of these items is retained in the pack, with a sheet. */
async function areKept(db: Pick<Db, "select">, packId: string, itemIds: number[]): Promise<boolean> {
  const kept = await db
    .select({ id: items.id })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(and(inArray(items.id, itemIds), eq(items.packId, packId), eq(items.state, "retained")));
  return kept.length === itemIds.length;
}

export type DigestChanges = { title: string; body: string; lang: DigestLang; itemIds: number[] };

export type DigestOutcome = "saved" | "published" | "corrected";

export type SaveResult =
  /** What the save did: kept a draft, published it, or corrected a published digest. */
  | { status: "done"; outcome: DigestOutcome; version: string }
  | { status: "unchanged"; version: string }
  /** Another member saved it since the version the changes start from: nothing was written. */
  | { status: "conflict"; conflict: Conflict<DigestFormValues> }
  | { status: "missing" }
  /** The cited items may only be reordered or removed, or put back with `replaces`: any other id is refused. */
  | { status: "unknown_items" }
  /** Another digest of the pack has that week and language. */
  | { status: "taken" };

/**
 * Saves a digest, and publishes it when `publish` is set and it is a draft. Editing a published digest is a
 * correction: it is dated, and stays public. Nothing is written when nothing changed, nor over a version of another
 * member that `editor` has not seen. With `replaces`, the member was shown that version and puts theirs in its place:
 * it may cite items the other one removed, as long as they are still kept.
 */
export async function saveDigest(
  db: Db,
  digestId: number,
  changes: DigestChanges,
  publish: boolean,
  now: Date,
  editor: Editor & { replaces?: boolean },
): Promise<SaveResult> {
  return db.transaction(async (tx) => {
    // Locks the row, so two saves of the same digest are applied one after the other: the second one is compared with
    // what the first one wrote.
    const [current] = await tx
      .select({
        packId: digests.packId,
        week: digests.week,
        title: digests.title,
        body: digests.body,
        lang: digests.lang,
        state: digests.state,
        updatedAt: digests.updatedAt,
        updatedBy: digests.updatedBy,
      })
      .from(digests)
      .where(eq(digests.id, digestId))
      .for("update");
    if (!current) {
      return { status: "missing" };
    }
    const cited = await tx
      .select({ itemId: digestItems.itemId })
      .from(digestItems)
      .where(eq(digestItems.digestId, digestId))
      .orderBy(asc(digestItems.position), asc(digestItems.itemId));
    const citedIds = cited.map((row) => row.itemId);
    const isPublished = current.state === "published";
    const itemsChanged = changes.itemIds.join(",") !== citedIds.join(",");
    const textChanged = changes.title !== current.title || changes.body !== current.body || changes.lang !== current.lang;

    // Before the other checks: what they would refuse may only come from the version the form has not seen.
    const stored = { ...current, itemIds: citedIds };
    const version = digestVersion(stored, isPublished);
    if ((itemsChanged || textChanged) && overwrites(editor, { version, updatedBy: current.updatedBy })) {
      const conflict = await describeConflict(tx, { ...current, version, published: isPublished, saved: digestFormOf(stored) });
      return { status: "conflict", conflict };
    }

    const added = changes.itemIds.filter((id) => !citedIds.includes(id));
    if (added.length > 0 && !(editor.replaces && (await areKept(tx, current.packId, added)))) {
      return { status: "unknown_items" };
    }

    const publishing = publish && current.state === "draft";
    if (!itemsChanged && !textChanged && !publishing) {
      return { status: "unchanged", version };
    }

    if (changes.lang !== current.lang) {
      const [other] = await tx
        .select({ id: digests.id })
        .from(digests)
        .where(
          and(
            eq(digests.packId, current.packId),
            eq(digests.week, current.week),
            eq(digests.lang, changes.lang),
            ne(digests.id, digestId),
          ),
        );
      if (other) {
        return { status: "taken" };
      }
    }

    const state: DigestState = publishing ? "published" : current.state;
    await tx
      .update(digests)
      .set({
        title: changes.title,
        body: changes.body,
        lang: changes.lang,
        state,
        updatedAt: now,
        updatedBy: editor.userId,
        ...(publishing ? { publishedAt: now } : {}),
        // A published digest that changes is a correction, shown with its date on the public page.
        ...(isPublished ? { correctedAt: now } : {}),
      })
      .where(eq(digests.id, digestId));

    if (itemsChanged) {
      const removed = citedIds.filter((id) => !changes.itemIds.includes(id));
      if (removed.length > 0) {
        await tx.delete(digestItems).where(and(eq(digestItems.digestId, digestId), inArray(digestItems.itemId, removed)));
      }
      for (const [position, itemId] of changes.itemIds.entries()) {
        await tx
          .update(digestItems)
          .set({ position })
          .where(and(eq(digestItems.digestId, digestId), eq(digestItems.itemId, itemId)));
      }
      if (added.length > 0) {
        await tx.insert(digestItems).values(added.map((itemId) => ({ digestId, itemId, position: changes.itemIds.indexOf(itemId) })));
      }
    }
    return {
      status: "done",
      outcome: publishing ? "published" : isPublished ? "corrected" : "saved",
      version: digestVersion(changes, state === "published"),
    };
  });
}

/** A published digest as the public list shows it. */
export type PublicDigestSummary = {
  week: string;
  lang: DigestLang;
  title: string;
  publishedAt: Date;
  correctedAt: Date | null;
};

/** The published digests of a pack, the latest week first, 20 per page; `total` counts them all. */
export async function listPublishedDigests(
  db: Db,
  packId: string,
  page: number,
): Promise<{ digests: PublicDigestSummary[]; total: number }> {
  const published = and(eq(digests.packId, packId), eq(digests.state, "published"));
  const safePage = Number.isSafeInteger(page) && page >= 1 ? page : 1;
  const [rows, [count]] = await Promise.all([
    db
      .select({
        week: digests.week,
        lang: digests.lang,
        title: digests.title,
        publishedAt: digests.publishedAt,
        correctedAt: digests.correctedAt,
      })
      .from(digests)
      .where(published)
      .orderBy(desc(digests.week), asc(digests.lang))
      .limit(PUBLIC_DIGESTS_PAGE_SIZE)
      .offset((safePage - 1) * PUBLIC_DIGESTS_PAGE_SIZE),
    db.select({ total: sql<number>`count(*)::int` }).from(digests).where(published),
  ]);
  // Published digests always have a date; the check constraint guarantees it, the filter tells the type.
  const listed = rows.flatMap((row) => (row.publishedAt ? [{ ...row, publishedAt: row.publishedAt }] : []));
  return { digests: listed, total: count?.total ?? 0 };
}

/** An item a published digest cites, with what its public page shows first. */
export type PublicCitedItem = { id: number; title: string; axis: string; summary: string; summaryLang: SheetLang };

/** A published digest with its pack and its cited items still retained. */
export type PublicDigest = PublicDigestSummary & {
  body: string;
  pack: { id: string; config: PackConfig };
  items: PublicCitedItem[];
};

/** A published digest of a pack by week and language; null for a draft or a digest that does not exist. */
export async function getPublishedDigest(
  db: Db,
  packId: string,
  week: string,
  lang: DigestLang,
): Promise<PublicDigest | null> {
  const [row] = await db
    .select({
      id: digests.id,
      week: digests.week,
      lang: digests.lang,
      title: digests.title,
      body: digests.body,
      publishedAt: digests.publishedAt,
      correctedAt: digests.correctedAt,
      packId: packs.id,
      packConfig: packs.config,
    })
    .from(digests)
    .innerJoin(packs, eq(packs.id, digests.packId))
    .where(and(eq(digests.packId, packId), eq(digests.week, week), eq(digests.lang, lang), eq(digests.state, "published")));
  if (!row || !row.publishedAt) {
    return null;
  }
  const cited = await db
    .select({
      id: items.id,
      title: items.title,
      axis: itemSheets.axis,
      summary: itemSheets.summary,
      summaryLang: itemSheets.summaryLang,
    })
    .from(digestItems)
    .innerJoin(items, eq(items.id, digestItems.itemId))
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    // Only retained items are public: one put back in the inbox since drops out of the list.
    .where(and(eq(digestItems.digestId, row.id), eq(items.state, "retained")))
    .orderBy(asc(digestItems.position), asc(items.id));
  return {
    week: row.week,
    lang: row.lang,
    title: row.title,
    body: row.body,
    publishedAt: row.publishedAt,
    correctedAt: row.correctedAt,
    pack: { id: row.packId, config: row.packConfig },
    items: cited,
  };
}
