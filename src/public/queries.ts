import { and, arrayContains, asc, desc, eq, gte, isNull, sql, type SQL } from "drizzle-orm";
import type { ItemFormat } from "@/collect/format";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { items, itemSheets, packs, sources, type Impact, type SheetLang } from "@/db/schema";
import { sourceName } from "@/inbox/queries";
import { foldedSql, likePattern } from "@/inbox/search";
import type { PackConfig, SourceConfig } from "@/packs/schema";
import type { SourceLang } from "@/retained/params";
import { sourceLang } from "@/retained/queries";
import { sheetScore, type Criterion } from "@/sheets/fields";
import { firstName } from "./members";
import { HYPHENS, publicSearchWords } from "./search";
import { countDecisionsBySource } from "@/sources/decisions";

/*
 * What the public pages read. Only retained items are public, and only what their sheet says about them: the
 * queries select the public columns one by one, so the feed excerpt never leaves the database. Of the members,
 * only the first name of whoever kept an item comes out (`keptBy`).
 */

/** The account name of the member who kept the item, null once the account is gone; reduced by `firstName`. */
const keeperName = () => user.name;

function keptByOf(name: string | null): string | null {
  return name === null ? null : firstName(name);
}

export const PUBLIC_PAGE_SIZE = 20;

/** A pack as public pages show it. `archivedAt` is set when the pack has left the pack files. */
export type PublicPack = { id: string; config: PackConfig; archivedAt: Date | null };

/** A retained item as a public pack page lists it. */
export type PublicItem = {
  id: number;
  title: string;
  url: string;
  /** The source's name, or the one typed by the member who added the item by hand. */
  sourceName: string;
  sourceLang: SourceLang;
  format: ItemFormat;
  publishedAt: Date | null;
  collectedAt: Date;
  decidedAt: Date | null;
  summary: string;
  summaryLang: SheetLang;
  /** Number of criteria met, out of 6. */
  score: number;
  impact: Impact;
  axis: string;
  tags: string[];
  /** First name of the member who kept the item; null once their account is gone. */
  keptBy: string | null;
};

export type PublicItemsQuery = {
  packId: string;
  page: number;
  axis?: string;
  tag?: string;
  lang?: SourceLang;
  /** Keeps the items kept at or after this date. */
  since?: Date;
  /** Words to find, all of them, in what the list shows of an item. */
  search?: string;
  /** Items per page, `PUBLIC_PAGE_SIZE` unless given. */
  limit?: number;
};

function normalizePage(page: number): number {
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/** A pack by id, archived or not, so that the links to its pages keep working; null when it does not exist. */
export async function getPublicPack(db: Db, packId: string): Promise<PublicPack | null> {
  const [row] = await db
    .select({ id: packs.id, config: packs.config, archivedAt: packs.archivedAt })
    .from(packs)
    .where(eq(packs.id, packId));
  return row ?? null;
}

/**
 * Between two fields searched as one text. A search never holds it (`parseSearch` drops the control characters), so
 * nothing typed can match across two fields.
 */
const FIELD_BREAK = "\u0001";

/**
 * The condition of a visitor's search: every word appears in what the list shows of the item (its title, its summary,
 * its tags or the name of its source), ignoring case, accents and hyphens. Undefined without a word to find.
 *
 * The fields are named here rather than given by the caller, unlike in the search of the member area, which reads the
 * excerpt. The excerpt is private: an item found by a word of it alone would tell that the word is there. The same
 * goes for the terms and the axes the collector found in it.
 *
 * The fields are folded once per item as a single text, however many words are typed.
 */
export function matchesPublicSearch(search: string | undefined): SQL | undefined {
  const words = search === undefined ? [] : publicSearchWords(search);
  if (words.length === 0) {
    return undefined;
  }
  const text = sql`concat_ws(${FIELD_BREAK}::text, ${items.title}, ${itemSheets.summary}, array_to_string(${itemSheets.tags}, ${FIELD_BREAK}::text), ${sourceName()})`;
  const spaced = sql`translate(${text}, ${HYPHENS}, ${" ".repeat(HYPHENS.length)})`;
  // The backslash of `likePattern` is the default escape character, which `like all` cannot name.
  return sql`${foldedSql(spaced)} like all (array[${sql.join(words.map((word) => sql`${likePattern(word)}`), sql`, `)}]::text[])`;
}

/**
 * The retained items of a pack with their sheet, the decision most recently made first, 20 per page. The
 * filters combine: the sheet's axis, one of its tags, the language of the item's source, the earliest
 * decision date and the words of a search.
 *
 * `total` counts the items that match the filters, before pagination; `packTotal` counts every retained item
 * of the pack, so the page can tell an empty pack from filters that match nothing. Without a filter they are the
 * same number, counted once.
 */
export async function listPublicItems(
  db: Db,
  opts: PublicItemsQuery,
): Promise<{ items: PublicItem[]; total: number; packTotal: number }> {
  const page = normalizePage(opts.page);
  const limit = opts.limit ?? PUBLIC_PAGE_SIZE;
  const filtered = [opts.axis, opts.tag, opts.lang, opts.since, opts.search].some((filter) => filter !== undefined);
  const retained = and(eq(items.packId, opts.packId), eq(items.state, "retained"));
  const matching = and(
    retained,
    opts.axis === undefined ? undefined : eq(itemSheets.axis, opts.axis),
    opts.tag === undefined ? undefined : arrayContains(itemSheets.tags, [opts.tag]),
    opts.lang === undefined ? undefined : eq(sourceLang(), opts.lang),
    opts.since === undefined ? undefined : gte(items.decidedAt, opts.since),
    matchesPublicSearch(opts.search),
  );

  const count = (where: SQL | undefined) =>
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(where)
      .then(([row]) => row?.total ?? 0);

  const [rows, packTotal, matched] = await Promise.all([
    db
      .select({
        id: items.id,
        title: items.title,
        url: items.url,
        sourceName: sourceName(),
        sourceLang: sourceLang(),
        format: items.format,
        publishedAt: items.publishedAt,
        collectedAt: items.collectedAt,
        decidedAt: items.decidedAt,
        summary: itemSheets.summary,
        summaryLang: itemSheets.summaryLang,
        authorIdentity: itemSheets.authorIdentity,
        intention: itemSheets.intention,
        freshness: itemSheets.freshness,
        evidence: itemSheets.evidence,
        crossChecked: itemSheets.crossChecked,
        relevance: itemSheets.relevance,
        impact: itemSheets.impact,
        axis: itemSheets.axis,
        tags: itemSheets.tags,
        keeper: keeperName(),
      })
      .from(items)
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .leftJoin(user, eq(user.id, items.decidedBy))
      .where(matching)
      .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id))
      .limit(limit)
      .offset((page - 1) * limit),
    count(retained),
    filtered ? count(matching) : null,
  ]);

  const listed = rows.map(
    ({ authorIdentity, intention, freshness, evidence, crossChecked, relevance, keeper, ...row }): PublicItem => ({
      ...row,
      score: sheetScore({ authorIdentity, intention, freshness, evidence, crossChecked, relevance }),
      keptBy: keptByOf(keeper),
    }),
  );
  return { items: listed, total: matched ?? packTotal, packTotal };
}

/** A retained item as its public page shows it: the item, its pack and its whole sheet but the author. */
export type PublicItemDetails = {
  id: number;
  title: string;
  url: string;
  sourceName: string;
  format: ItemFormat;
  publishedAt: Date | null;
  collectedAt: Date;
  decidedAt: Date | null;
  pack: PublicPack;
  summary: string;
  summaryLang: SheetLang;
  /** Each criterion of the reliability grid, met or not. */
  criteria: Record<Criterion, boolean>;
  score: number;
  impact: Impact;
  impactNote: string;
  axis: string;
  tags: string[];
  /** As stored; the page renders only the http(s) ones as links. */
  links: string[];
  /** First name of the member who kept the item; null once their account is gone. */
  keptBy: string | null;
};

/** A retained item with its sheet; null when it does not exist or is not retained. */
export async function getPublicItem(db: Db, itemId: number): Promise<PublicItemDetails | null> {
  const [row] = await db
    .select({
      id: items.id,
      title: items.title,
      url: items.url,
      sourceName: sourceName(),
      format: items.format,
      publishedAt: items.publishedAt,
      collectedAt: items.collectedAt,
      decidedAt: items.decidedAt,
      packId: packs.id,
      packConfig: packs.config,
      packArchivedAt: packs.archivedAt,
      summary: itemSheets.summary,
      summaryLang: itemSheets.summaryLang,
      authorIdentity: itemSheets.authorIdentity,
      intention: itemSheets.intention,
      freshness: itemSheets.freshness,
      evidence: itemSheets.evidence,
      crossChecked: itemSheets.crossChecked,
      relevance: itemSheets.relevance,
      impact: itemSheets.impact,
      impactNote: itemSheets.impactNote,
      axis: itemSheets.axis,
      tags: itemSheets.tags,
      links: itemSheets.links,
      keeper: keeperName(),
    })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .innerJoin(sources, eq(items.sourceId, sources.id))
    .innerJoin(packs, eq(items.packId, packs.id))
    .leftJoin(user, eq(user.id, items.decidedBy))
    .where(and(eq(items.id, itemId), eq(items.state, "retained")));
  if (!row) {
    return null;
  }
  const {
    packId,
    packConfig,
    packArchivedAt,
    authorIdentity,
    intention,
    freshness,
    evidence,
    crossChecked,
    relevance,
    keeper,
    ...rest
  } = row;
  const criteria = { authorIdentity, intention, freshness, evidence, crossChecked, relevance };
  return {
    ...rest,
    pack: { id: packId, config: packConfig, archivedAt: packArchivedAt },
    criteria,
    score: sheetScore(criteria),
    keptBy: keptByOf(keeper),
  };
}

/**
 * A source of a pack as its public method page shows it: what it is and how much of it was kept. Its owner,
 * its errors and its runs stay private.
 */
export type PublicSource = {
  id: string;
  name: string;
  /** The source of the items added by hand, shown under a name of the interface. */
  manual: boolean;
  lang: SourceConfig["lang"];
  category: SourceConfig["category"];
  method: SourceConfig["method"];
  /** When the source left the pack files; null while it is in them. */
  removedAt: Date | null;
  /** Items kept, all time. */
  retained: number;
  /** Items kept or discarded, all time: the items a member judged. */
  sorted: number;
};

/** Every source of a pack, removed ones included, by name, with the decisions made on its items. */
export async function listPublicSources(db: Db, packId: string): Promise<PublicSource[]> {
  const [rows, counts] = await Promise.all([
    db
      .select({
        id: sources.id,
        name: sources.name,
        type: sources.type,
        lang: sources.lang,
        category: sources.category,
        method: sources.method,
        removedAt: sources.removedAt,
      })
      .from(sources)
      .where(eq(sources.packId, packId))
      .orderBy(asc(sources.name), asc(sources.id)),
    countDecisionsBySource(db, packId),
  ]);

  return rows.map(({ type, ...row }) => {
    const { retained = 0, discarded = 0 } = counts.get(row.id) ?? {};
    return { ...row, manual: type === "manual", retained, sorted: retained + discarded };
  });
}

/** A pack as the home page shows it: what it watches and how many of its items are public. */
export type PublicPackSummary = PublicPack & { retained: number };

/**
 * Every pack of the pack files, in a stable order, with the number of its retained items that have a sheet (those
 * its page lists). An archived pack is left out unless `archived` is set; its pages stay reachable by their address.
 */
export async function listPublicPacks(db: Db, opts: { archived?: boolean } = {}): Promise<PublicPackSummary[]> {
  return db
    .select({
      id: packs.id,
      config: packs.config,
      archivedAt: packs.archivedAt,
      // Counted on the sheet, so that a retained item without one, which no page lists, is left out.
      retained: sql<number>`count(${itemSheets.itemId})::int`,
    })
    .from(packs)
    // Left joins, so that a pack with nothing kept yet is listed with 0.
    .leftJoin(items, and(eq(items.packId, packs.id), eq(items.state, "retained")))
    .leftJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(opts.archived ? undefined : isNull(packs.archivedAt))
    .groupBy(packs.id)
    .orderBy(asc(packs.id));
}

/** A retained item as the home page shows it, among the latest kept of every pack. */
export type LatestPublicItem = {
  id: number;
  title: string;
  pack: PublicPack;
  decidedAt: Date | null;
  summary: string;
  summaryLang: SheetLang;
  score: number;
  /** First name of the member who kept the item; null once their account is gone. */
  keptBy: string | null;
};

export const LATEST_ITEMS = 6;

/** The latest retained items of every pack together, or of one pack, the decision most recently made first. */
export async function listLatestPublicItems(
  db: Db,
  limit: number = LATEST_ITEMS,
  packId?: string,
): Promise<LatestPublicItem[]> {
  const rows = await db
    .select({
      id: items.id,
      title: items.title,
      packId: packs.id,
      packConfig: packs.config,
      packArchivedAt: packs.archivedAt,
      decidedAt: items.decidedAt,
      summary: itemSheets.summary,
      summaryLang: itemSheets.summaryLang,
      authorIdentity: itemSheets.authorIdentity,
      intention: itemSheets.intention,
      freshness: itemSheets.freshness,
      evidence: itemSheets.evidence,
      crossChecked: itemSheets.crossChecked,
      relevance: itemSheets.relevance,
      keeper: keeperName(),
    })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .innerJoin(packs, eq(items.packId, packs.id))
    .leftJoin(user, eq(user.id, items.decidedBy))
    .where(and(eq(items.state, "retained"), packId === undefined ? undefined : eq(items.packId, packId)))
    .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id))
    .limit(limit);

  return rows.map(
    ({ packId, packConfig, packArchivedAt, authorIdentity, intention, freshness, evidence, crossChecked, relevance, keeper, ...row }) => ({
      ...row,
      pack: { id: packId, config: packConfig, archivedAt: packArchivedAt },
      score: sheetScore({ authorIdentity, intention, freshness, evidence, crossChecked, relevance }),
      keptBy: keptByOf(keeper),
    }),
  );
}
