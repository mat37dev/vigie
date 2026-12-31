import { and, eq, gte, inArray, lt, not, sql } from "drizzle-orm";
import { termKey } from "@/collect/filter";
import type { Db } from "@/db/client";
import { items, sources } from "@/db/schema";
import { wasRescued } from "@/filter-sample/rescued";
import type { PackConfig } from "@/packs/schema";
import { retentionRate } from "./decisions";
import { type ReadjustmentSpan, spanBounds } from "./readjustment";

/*
 * The keep rate of each term of a pack: of the items it let into the inbox, the share members kept. It tells which
 * term brings items nobody wants. Private, like the rest of the readjustment page.
 */

/** Below this many sorted items, a rate says little: the term is marked as such and comes after the others. */
export const TERM_MIN_SORTED = 10;

export type TermRow = {
  /** As the pack writes it now, else as it was recorded. */
  term: string;
  /** Items the term let in that a member discarded in the window. */
  discarded: number;
  /** Items the term let in that a member kept in the window. */
  retained: number;
  /** retained / (retained + discarded); null when nothing was decided in the window. */
  rate: number | null;
  /** Something was decided, but on fewer than `TERM_MIN_SORTED` items. */
  fewItems: boolean;
  /** The term has left the pack since. */
  removed: boolean;
};

export type TermReadjustment = {
  rows: TermRow[];
  /** Items sorted in the window that came through the terms before these were recorded: no term is counted for them. */
  unrecorded: number;
  /** Items sorted in the window that no term let in: from a source that keeps everything, added by hand, or rescued. */
  ungated: number;
};

/**
 * Every term of the pack, with the decisions of the span on the items it let in; then the terms
 * that left the pack, when they have some. An item that several terms let in counts for each of them.
 *
 * Only the sources filtered by the terms count, as their setting stands now: on the others an item enters whatever
 * the terms say. An item a member rescued from the filter counts for none either, even when an exclusion had set it
 * aside in spite of the terms found in it. The terms with the lowest rates come first, those with few items after
 * them, those with none last.
 */
export async function listTermReadjustment(
  db: Db,
  pack: { id: string; config: Pick<PackConfig, "terms"> },
  span: ReadjustmentSpan,
): Promise<TermReadjustment> {
  const { since, until } = spanBounds(span);
  const sorted = and(
    eq(items.packId, pack.id),
    inArray(items.state, ["retained", "discarded"]),
    gte(items.decidedAt, since),
    until && lt(items.decidedAt, until),
  );
  const [counts, [rest]] = await Promise.all([
    db
      .select({
        term: sql<string>`matched.term`,
        retained: sql<number>`count(*) filter (where ${items.state} = 'retained')::int`,
        discarded: sql<number>`count(*) filter (where ${items.state} = 'discarded')::int`,
      })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .innerJoin(sql`lateral unnest(${items.matchedTerms}) as matched(term)`, sql`true`)
      .where(and(sorted, eq(sources.filter, "terms"), not(wasRescued())))
      .groupBy(sql`matched.term`)
      .orderBy(sql`matched.term`),
    db
      .select({
        unrecorded: sql<number>`count(*) filter (where ${sources.filter} = 'terms' and ${items.matchedTerms} is null and not ${wasRescued()})::int`,
        ungated: sql<number>`count(*) filter (where ${sources.filter} = 'all' or cardinality(${items.matchedTerms}) = 0 or ${wasRescued()})::int`,
      })
      .from(items)
      .innerJoin(sources, eq(items.sourceId, sources.id))
      .where(sorted),
  ]);

  // By key, so that a term rewritten with a hyphen, a capital or an accent stays the same term.
  const byKey = new Map<string, Pick<TermRow, "term" | "retained" | "discarded" | "removed">>();
  for (const term of pack.config.terms) {
    const key = termKey(term);
    if (!byKey.has(key)) byKey.set(key, { term, retained: 0, discarded: 0, removed: false });
  }
  for (const { term, retained, discarded } of counts) {
    const key = termKey(term);
    const row = byKey.get(key) ?? { term, retained: 0, discarded: 0, removed: true };
    byKey.set(key, { ...row, retained: row.retained + retained, discarded: row.discarded + discarded });
  }

  const rows = [...byKey.values()].map((row): TermRow => {
    const total = row.retained + row.discarded;
    return { ...row, rate: retentionRate(row), fewItems: total > 0 && total < TERM_MIN_SORTED };
  });
  const rank = (row: TermRow) => (row.rate === null ? 2 : row.fewItems ? 1 : 0);
  rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.rate ?? 0) - (b.rate ?? 0) ||
      b.retained + b.discarded - (a.retained + a.discarded) ||
      a.term.localeCompare(b.term, undefined, { sensitivity: "base" }),
  );
  return { rows, unrecorded: rest?.unrecorded ?? 0, ungated: rest?.ungated ?? 0 };
}
