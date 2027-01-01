import { and, asc, desc, eq, inArray, like, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { articleItems, articles, digestItems, digests, items, itemSheets, packs, type SheetLang } from "@/db/schema";
import { type Conflict, describeConflict, type Editor, overwrites } from "@/drafts/conflict";
import type { PackConfig } from "@/packs/schema";
import type { ArticleLang, ArticleState } from "./fields";
import { articleFormOf, type ArticleFormValues, articleVersion } from "./form";
import { freeSlug } from "./slug";

/*
 * Articles are read in two places, like digests. The private pages see every article, drafts included. The
 * public pages see published articles only, and of the items they cite only those still retained, with the
 * columns a public page may show: never the author, never an excerpt.
 */

export const PUBLIC_ARTICLES_PAGE_SIZE = 20;

/** How many times a new article tries another numbered slug when another member took it at the same moment. */
const SLUG_ATTEMPTS = 5;

export type NewArticle = { packId: string; title: string; slug: string; lang: ArticleLang; authorId: string };

/** The slugs of a pack that `slug`, or a numbered form of it, could collide with. */
async function slugsLike(db: Pick<Db, "select">, packId: string, slug: string, exceptId?: number): Promise<Set<string>> {
  // A slug holds letters, digits and hyphens only, none of which `like` reads as a wildcard.
  const rows = await db
    .select({ slug: articles.slug })
    .from(articles)
    .where(and(eq(articles.packId, packId), like(articles.slug, `${slug}%`), exceptId === undefined ? undefined : ne(articles.id, exceptId)));
  return new Set(rows.map((row) => row.slug));
}

/**
 * Creates a draft with an empty text. Its slug is the one given, or the first numbered form of it still free in
 * the pack (`agentforce-2`). Returns the new article's id and slug.
 */
export async function createArticle(db: Db, article: NewArticle, now: Date): Promise<{ id: number; slug: string }> {
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt += 1) {
    const slug = freeSlug(article.slug, await slugsLike(db, article.packId, article.slug));
    const [row] = await db
      .insert(articles)
      .values({ ...article, slug, updatedBy: article.authorId, createdAt: now, updatedAt: now })
      // Another member took the same slug between the read and the insert: try the next number.
      .onConflictDoNothing({ target: [articles.packId, articles.slug] })
      .returning({ id: articles.id, slug: articles.slug });
    if (row) {
      return row;
    }
  }
  throw new Error(`No free slug for "${article.slug}" in pack ${article.packId}`);
}

/** An article as the private list shows it. */
export type ArticleSummary = {
  id: number;
  slug: string;
  title: string;
  lang: ArticleLang;
  state: ArticleState;
  updatedAt: Date;
  publishedAt: Date | null;
  correctedAt: Date | null;
  itemCount: number;
};

/** Every article of a pack, drafts included, the one most recently saved first. */
export async function listPackArticles(db: Db, packId: string): Promise<ArticleSummary[]> {
  return db
    .select({
      id: articles.id,
      slug: articles.slug,
      title: articles.title,
      lang: articles.lang,
      state: articles.state,
      updatedAt: articles.updatedAt,
      publishedAt: articles.publishedAt,
      correctedAt: articles.correctedAt,
      itemCount: sql<number>`count(${articleItems.itemId})::int`,
    })
    .from(articles)
    .leftJoin(articleItems, eq(articleItems.articleId, articles.id))
    .where(eq(articles.packId, packId))
    .groupBy(articles.id)
    .orderBy(desc(articles.updatedAt), desc(articles.id));
}

/** An item an article cites, as the edit form lists it. */
export type ArticleCitedItem = {
  id: number;
  title: string;
  axis: string | null;
  /** Whether the item is still retained with a sheet, so its public page exists. */
  retained: boolean;
};

/** An article with everything its edit page needs. */
export type ArticleDetails = {
  id: number;
  pack: { id: string; config: PackConfig };
  slug: string;
  title: string;
  body: string;
  lang: ArticleLang;
  state: ArticleState;
  publishedAt: Date | null;
  correctedAt: Date | null;
  items: ArticleCitedItem[];
};

/** An article, draft or published, with its pack and cited items; null when it does not exist. */
export async function getArticle(db: Db, articleId: number): Promise<ArticleDetails | null> {
  const [row] = await db
    .select({
      id: articles.id,
      packId: packs.id,
      packConfig: packs.config,
      slug: articles.slug,
      title: articles.title,
      body: articles.body,
      lang: articles.lang,
      state: articles.state,
      publishedAt: articles.publishedAt,
      correctedAt: articles.correctedAt,
    })
    .from(articles)
    .innerJoin(packs, eq(packs.id, articles.packId))
    .where(eq(articles.id, articleId));
  if (!row) {
    return null;
  }
  const cited = await db
    .select({ id: items.id, title: items.title, state: items.state, axis: itemSheets.axis })
    .from(articleItems)
    .innerJoin(items, eq(items.id, articleItems.itemId))
    .leftJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(eq(articleItems.articleId, articleId))
    .orderBy(asc(articleItems.position), asc(items.id));
  const { packId, packConfig, ...rest } = row;
  return {
    ...rest,
    pack: { id: packId, config: packConfig },
    items: cited.map(({ state, ...item }) => ({ ...item, retained: state === "retained" && item.axis !== null })),
  };
}

/** A retained item an article may cite, as the form's search offers it. */
export type CitableItem = { id: number; title: string; axis: string };

/** The retained items of a pack with a sheet, the last kept first: those an article may cite. */
export async function listCitableItems(db: Db, packId: string): Promise<CitableItem[]> {
  return db
    .select({ id: items.id, title: items.title, axis: itemSheets.axis })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(and(eq(items.packId, packId), eq(items.state, "retained")))
    .orderBy(sql`${items.decidedAt} desc nulls last`, desc(items.id));
}

export type ArticleChanges = {
  title: string;
  /** The slug to set, `auto` when made from the title; null keeps the current one. */
  slug: { value: string; auto: boolean } | null;
  body: string;
  lang: ArticleLang;
  itemIds: number[];
};

export type ArticleOutcome = "saved" | "published" | "corrected";

export type SaveArticleResult =
  /** What the save did: kept a draft, published it, or corrected a published article. */
  | { status: "done"; outcome: ArticleOutcome; slug: string; version: string }
  | { status: "unchanged"; version: string }
  /** Another member saved it since the version the changes start from: nothing was written. */
  | { status: "conflict"; conflict: Conflict<ArticleFormValues> }
  | { status: "missing" }
  /** An item that is neither cited already nor retained with a sheet in the article's pack. */
  | { status: "unknown_items" }
  /** Another article of the pack has the slug the member typed. */
  | { status: "taken" };

/**
 * Saves an article, and publishes it when `publish` is set and it is a draft. Editing a published article is a
 * correction: it is dated, and stays public. A published article keeps its slug, so its address never breaks.
 * Nothing is written when nothing changed, nor over a version of another member that `editor` has not seen.
 */
export async function saveArticle(
  db: Db,
  articleId: number,
  changes: ArticleChanges,
  publish: boolean,
  now: Date,
  editor: Editor,
): Promise<SaveArticleResult> {
  return db.transaction(async (tx) => {
    // Locks the row, so two saves of the same article are applied one after the other: the second one is compared
    // with what the first one wrote.
    const [current] = await tx
      .select({
        packId: articles.packId,
        slug: articles.slug,
        title: articles.title,
        body: articles.body,
        lang: articles.lang,
        state: articles.state,
        updatedAt: articles.updatedAt,
        updatedBy: articles.updatedBy,
      })
      .from(articles)
      .where(eq(articles.id, articleId))
      .for("update");
    if (!current) {
      return { status: "missing" };
    }
    const cited = await tx
      .select({ itemId: articleItems.itemId })
      .from(articleItems)
      .where(eq(articleItems.articleId, articleId))
      .orderBy(asc(articleItems.position), asc(articleItems.itemId));
    const citedIds = cited.map((row) => row.itemId);
    const isPublished = current.state === "published";
    const itemsChanged = changes.itemIds.join(",") !== citedIds.join(",");
    const fieldsChanged = changes.title !== current.title || changes.body !== current.body || changes.lang !== current.lang;

    // Before the other checks: what they would refuse may only come from the version the form has not seen.
    const stored = { ...current, itemIds: citedIds };
    const version = articleVersion(stored, isPublished);
    const slugAsked = !isPublished && changes.slug !== null && changes.slug.value !== current.slug;
    if ((itemsChanged || fieldsChanged || slugAsked) && overwrites(editor, { version, updatedBy: current.updatedBy })) {
      const conflict = await describeConflict(tx, { ...current, version, published: isPublished, saved: articleFormOf(stored, isPublished) });
      return { status: "conflict", conflict };
    }

    // An item cited already stays citable even once put back in the inbox (it is left out of the public page);
    // a new one must be retained, with a sheet, in the article's pack.
    const added = changes.itemIds.filter((id) => !citedIds.includes(id));
    if (added.length > 0) {
      const allowed = await tx
        .select({ id: items.id })
        .from(items)
        .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
        .where(and(inArray(items.id, added), eq(items.packId, current.packId), eq(items.state, "retained")));
      if (allowed.length !== added.length) {
        return { status: "unknown_items" };
      }
    }

    let slug = current.slug;
    if (slugAsked && changes.slug !== null) {
      const taken = await slugsLike(tx, current.packId, changes.slug.value, articleId);
      if (taken.has(changes.slug.value) && !changes.slug.auto) {
        return { status: "taken" };
      }
      slug = freeSlug(changes.slug.value, taken);
    }

    const textChanged = fieldsChanged || slug !== current.slug;
    const publishing = publish && current.state === "draft";
    if (!itemsChanged && !textChanged && !publishing) {
      return { status: "unchanged", version };
    }

    const state: ArticleState = publishing ? "published" : current.state;
    await tx
      .update(articles)
      .set({
        slug,
        title: changes.title,
        body: changes.body,
        lang: changes.lang,
        state,
        updatedAt: now,
        updatedBy: editor.userId,
        ...(publishing ? { publishedAt: now } : {}),
        // A published article that changes is a correction, shown with its date on the public page.
        ...(isPublished ? { correctedAt: now } : {}),
      })
      .where(eq(articles.id, articleId));

    if (itemsChanged) {
      await tx.delete(articleItems).where(eq(articleItems.articleId, articleId));
      if (changes.itemIds.length > 0) {
        await tx
          .insert(articleItems)
          .values(changes.itemIds.map((itemId, position) => ({ articleId, itemId, position })));
      }
    }
    return {
      status: "done",
      outcome: publishing ? "published" : isPublished ? "corrected" : "saved",
      slug,
      version: articleVersion({ ...changes, slug }, state === "published"),
    };
  });
}

/** A published article as the public list shows it. */
export type PublicArticleSummary = {
  slug: string;
  title: string;
  lang: ArticleLang;
  publishedAt: Date;
  correctedAt: Date | null;
};

/** The published articles of a pack, the latest published first, 20 per page; `total` counts them all. */
export async function listPublishedArticles(
  db: Db,
  packId: string,
  page: number,
): Promise<{ articles: PublicArticleSummary[]; total: number }> {
  const published = and(eq(articles.packId, packId), eq(articles.state, "published"));
  const safePage = Number.isSafeInteger(page) && page >= 1 ? page : 1;
  const [rows, [count]] = await Promise.all([
    db
      .select({
        slug: articles.slug,
        title: articles.title,
        lang: articles.lang,
        publishedAt: articles.publishedAt,
        correctedAt: articles.correctedAt,
      })
      .from(articles)
      .where(published)
      .orderBy(desc(articles.publishedAt), desc(articles.id))
      .limit(PUBLIC_ARTICLES_PAGE_SIZE)
      .offset((safePage - 1) * PUBLIC_ARTICLES_PAGE_SIZE),
    db.select({ total: sql<number>`count(*)::int` }).from(articles).where(published),
  ]);
  // Published articles always have a date; the check constraint guarantees it, the filter tells the type.
  const listed = rows.flatMap((row) => (row.publishedAt ? [{ ...row, publishedAt: row.publishedAt }] : []));
  return { articles: listed, total: count?.total ?? 0 };
}

/** An item a published article cites, with what its public page shows first. */
export type PublicArticleItem = { id: number; title: string; axis: string; summary: string; summaryLang: SheetLang };

/** A published article with its pack and its cited items still retained. */
export type PublicArticle = PublicArticleSummary & {
  body: string;
  pack: { id: string; config: PackConfig };
  items: PublicArticleItem[];
};

/** A published article of a pack by slug; null for a draft or an article that does not exist. */
export async function getPublishedArticle(db: Db, packId: string, slug: string): Promise<PublicArticle | null> {
  const [row] = await db
    .select({
      id: articles.id,
      slug: articles.slug,
      title: articles.title,
      lang: articles.lang,
      body: articles.body,
      publishedAt: articles.publishedAt,
      correctedAt: articles.correctedAt,
      packId: packs.id,
      packConfig: packs.config,
    })
    .from(articles)
    .innerJoin(packs, eq(packs.id, articles.packId))
    .where(and(eq(articles.packId, packId), eq(articles.slug, slug), eq(articles.state, "published")));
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
    .from(articleItems)
    .innerJoin(items, eq(items.id, articleItems.itemId))
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    // Only retained items are public: one put back in the inbox since drops out of the list.
    .where(and(eq(articleItems.articleId, row.id), eq(items.state, "retained")))
    .orderBy(asc(articleItems.position), asc(items.id));
  return {
    slug: row.slug,
    title: row.title,
    lang: row.lang,
    body: row.body,
    publishedAt: row.publishedAt,
    correctedAt: row.correctedAt,
    pack: { id: row.packId, config: row.packConfig },
    items: cited,
  };
}

/** A published article or digest that cites an item, as the item's public page lists it. */
export type Citation =
  | { kind: "article"; packId: string; slug: string; title: string; lang: ArticleLang; publishedAt: Date }
  | { kind: "digest"; packId: string; week: string; title: string; lang: ArticleLang; publishedAt: Date };

/** The published articles and digests that cite an item, the latest published first. Drafts never show. */
export async function listCitations(db: Db, itemId: number): Promise<Citation[]> {
  const [articleRows, digestRows] = await Promise.all([
    db
      .select({
        packId: articles.packId,
        slug: articles.slug,
        title: articles.title,
        lang: articles.lang,
        publishedAt: articles.publishedAt,
      })
      .from(articleItems)
      .innerJoin(articles, eq(articles.id, articleItems.articleId))
      .where(and(eq(articleItems.itemId, itemId), eq(articles.state, "published"))),
    db
      .select({
        packId: digests.packId,
        week: digests.week,
        title: digests.title,
        lang: digests.lang,
        publishedAt: digests.publishedAt,
      })
      .from(digestItems)
      .innerJoin(digests, eq(digests.id, digestItems.digestId))
      .where(and(eq(digestItems.itemId, itemId), eq(digests.state, "published"))),
  ]);
  const citations: Citation[] = [
    ...articleRows.flatMap((row) => (row.publishedAt ? [{ kind: "article" as const, ...row, publishedAt: row.publishedAt }] : [])),
    ...digestRows.flatMap((row) => (row.publishedAt ? [{ kind: "digest" as const, ...row, publishedAt: row.publishedAt }] : [])),
  ];
  return citations.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
}
