import { and, eq, inArray } from "drizzle-orm";
import type { ArticleLang } from "@/articles/fields";
import type { Db } from "@/db/client";
import { articleItems, articles, IMPACTS, type Impact, items, itemSheets, type SheetLang, sources } from "@/db/schema";
import { sourceName } from "@/inbox/queries";
import type { PackConfig } from "@/packs/schema";
import { type EvidenceTarget, parseEvidence } from "./evidence";

/*
 * What supports the decision of a pack, read by its public page. The public rules are those of the other pages:
 * only an item still retained with a sheet, only a published article, and never an excerpt, which is not even
 * selected. What the pack file cites but cannot be shown is reported apart, for the members.
 */

export type EvidenceItem = {
  kind: "item";
  id: number;
  title: string;
  sourceName: string;
  date: Date;
  summary: string;
  /** The language of the summary and of the note on the impact. */
  summaryLang: SheetLang;
  impact: Impact;
  impactNote: string;
};

export type EvidenceArticle = {
  kind: "article";
  slug: string;
  title: string;
  lang: ArticleLang;
  /** Markdown. */
  body: string;
  date: Date;
  /** An article has no sheet: its impact is the highest among the items it cites; null when it cites none. */
  impact: Impact | null;
  /** The items it cites that are still kept. */
  citedCount: number;
};

export type Evidence = EvidenceItem | EvidenceArticle;

/** Why a cited address is left out of the public page. */
export type EvidenceIssueReason = "missing" | "notKept" | "notPublished" | "otherPack";
export type EvidenceIssue = { link: string; reason: EvidenceIssueReason };

type Resolved = Evidence | EvidenceIssueReason;

async function findItems(db: Db, packId: string, ids: number[]): Promise<Map<number, Resolved>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      id: items.id,
      packId: items.packId,
      state: items.state,
      title: items.title,
      sourceName: sourceName(),
      publishedAt: items.publishedAt,
      collectedAt: items.collectedAt,
      summary: itemSheets.summary,
      summaryLang: itemSheets.summaryLang,
      impact: itemSheets.impact,
      impactNote: itemSheets.impactNote,
    })
    .from(items)
    .innerJoin(sources, eq(items.sourceId, sources.id))
    .leftJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(inArray(items.id, ids));
  return new Map(
    rows.map(({ packId: itemPack, state, publishedAt, collectedAt, summary, summaryLang, impact, impactNote, ...row }): [number, Resolved] => {
      if (itemPack !== packId) {
        return [row.id, "otherPack"];
      }
      if (state !== "retained" || summary === null || summaryLang === null || impact === null || impactNote === null) {
        return [row.id, "notKept"];
      }
      return [row.id, { kind: "item", ...row, date: publishedAt ?? collectedAt, summary, summaryLang, impact, impactNote }];
    }),
  );
}

async function findArticles(db: Db, packId: string, slugs: string[]): Promise<Map<string, Resolved>> {
  if (slugs.length === 0) {
    return new Map();
  }
  const [rows, cited] = await Promise.all([
    db
      .select({
        slug: articles.slug,
        title: articles.title,
        lang: articles.lang,
        body: articles.body,
        state: articles.state,
        publishedAt: articles.publishedAt,
      })
      .from(articles)
      .where(and(eq(articles.packId, packId), inArray(articles.slug, slugs))),
    db
      .select({ slug: articles.slug, impact: itemSheets.impact })
      .from(articleItems)
      .innerJoin(articles, eq(articles.id, articleItems.articleId))
      .innerJoin(items, eq(items.id, articleItems.itemId))
      .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
      .where(and(eq(articles.packId, packId), inArray(articles.slug, slugs), eq(items.state, "retained"))),
  ]);
  return new Map(
    rows.map(({ state, publishedAt, ...row }): [string, Resolved] => {
      if (state !== "published" || publishedAt === null) {
        return [row.slug, "notPublished"];
      }
      const impacts = cited.filter((entry) => entry.slug === row.slug).map((entry) => entry.impact);
      // IMPACTS goes from the lowest to the highest.
      const impact = IMPACTS.findLast((level) => impacts.includes(level)) ?? null;
      return [row.slug, { kind: "article", ...row, date: publishedAt, impact, citedCount: impacts.length }];
    }),
  );
}

/**
 * The evidence of a pack's decision, in the order of the pack file: what the public page shows, and what it
 * leaves out with the reason. An address that no longer leads anywhere never fails the page.
 */
export async function resolveEvidence(
  db: Db,
  packId: string,
  links: readonly string[],
): Promise<{ shown: Evidence[]; issues: EvidenceIssue[] }> {
  const targets = links.map((link) => ({ link, target: parseEvidence(link) }));
  const ofKind = <K extends EvidenceTarget["kind"]>(kind: K) =>
    targets.flatMap(({ target }) => (target?.kind === kind ? [target as Extract<EvidenceTarget, { kind: K }>] : []));
  const [foundItems, foundArticles] = await Promise.all([
    findItems(db, packId, ofKind("item").map((target) => target.id)),
    findArticles(db, packId, ofKind("article").flatMap((target) => (target.packId === packId ? [target.slug] : []))),
  ]);
  const resolve = (target: EvidenceTarget | null): Resolved => {
    if (target === null) {
      return "missing";
    }
    if (target.kind === "item") {
      return foundItems.get(target.id) ?? "missing";
    }
    return target.packId === packId ? (foundArticles.get(target.slug) ?? "missing") : "otherPack";
  };

  const shown: Evidence[] = [];
  const issues: EvidenceIssue[] = [];
  for (const { link, target } of targets) {
    const resolved = resolve(target);
    if (typeof resolved === "string") {
      issues.push({ link, reason: resolved });
    } else {
      shown.push(resolved);
    }
  }
  return { shown, issues };
}

export type PackEvidenceIssues = { packId: string; issues: EvidenceIssue[] };

/** The packs whose decision cites something its public page has to leave out; the others are not listed. */
export async function listEvidenceIssues(
  db: Db,
  packs: ReadonlyArray<{ id: string; config: Pick<PackConfig, "decision"> }>,
): Promise<PackEvidenceIssues[]> {
  const checked = await Promise.all(
    packs.map(async ({ id, config }) => ({
      packId: id,
      issues: (await resolveEvidence(db, id, config.decision?.evidence ?? [])).issues,
    })),
  );
  return checked.filter((entry) => entry.issues.length > 0);
}

const REASONS: Record<EvidenceIssueReason, string> = {
  missing: "does not exist",
  notKept: "is not kept, or no longer",
  notPublished: "is not published",
  otherPack: "belongs to another pack",
};

/** The same list for the log of the collector, empty when there is nothing to report. */
export function renderEvidenceIssues(packs: readonly PackEvidenceIssues[]): string {
  return packs
    .map(({ packId, issues }) =>
      [
        `${packId}: the decision page hides ${issues.length} of the evidence of pack.yml`,
        ...issues.map(({ link, reason }) => `  ${link}: ${REASONS[reason]}`),
      ].join("\n"),
    )
    .join("\n");
}
