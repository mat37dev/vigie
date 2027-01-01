import { and, eq, gte, lt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, itemSheets } from "@/db/schema";
import { sheetScore } from "@/sheets/fields";

/*
 * What the sheets say of the items kept from each source: their average score on the reliability grid, and the share
 * of high impacts. It grades the items members chose to keep, not the source: one that gave a single good item out of
 * two hundred can have 6 out of 6. So the number of sheets always goes with the figures.
 */

export type SheetGrades = {
  /** Kept items with a sheet: what the two figures below stand on. */
  sheets: number;
  /** Average number of criteria met, from 0 to 6 (`sheetScore`); null without a sheet. */
  score: number | null;
  /** Sheets with a high impact. */
  highImpact: number;
  /** highImpact / sheets; null without a sheet. */
  highImpactRate: number | null;
};

/** A source with no sheet. */
export const NO_GRADES: Readonly<SheetGrades> = { sheets: 0, score: null, highImpact: 0, highImpactRate: null };

/**
 * The grades of each source over the items members kept since `since` (and before `until`), by source id; a source
 * with no sheet is absent. The date is the decision's, not that of the sheet, so these are the items the table counts
 * as kept. An item put back in the inbox keeps its sheet, and stays out like the discarded ones. An item several
 * sources brought counts for its own source only, like the kept items.
 */
export async function gradeSheetsBySource(db: Db, packId: string, since: Date, until?: Date): Promise<Map<string, SheetGrades>> {
  const rows = await db
    .select({
      sourceId: items.sourceId,
      impact: itemSheets.impact,
      authorIdentity: itemSheets.authorIdentity,
      intention: itemSheets.intention,
      freshness: itemSheets.freshness,
      evidence: itemSheets.evidence,
      crossChecked: itemSheets.crossChecked,
      relevance: itemSheets.relevance,
    })
    .from(items)
    .innerJoin(itemSheets, eq(itemSheets.itemId, items.id))
    .where(
      and(
        eq(items.packId, packId),
        eq(items.state, "retained"),
        gte(items.decidedAt, since),
        until && lt(items.decidedAt, until),
      ),
    );
  const totals = new Map<string, { sheets: number; points: number; highImpact: number }>();
  for (const { sourceId, impact, ...criteria } of rows) {
    const total = totals.get(sourceId) ?? { sheets: 0, points: 0, highImpact: 0 };
    total.sheets += 1;
    total.points += sheetScore(criteria);
    total.highImpact += impact === "high" ? 1 : 0;
    totals.set(sourceId, total);
  }
  return new Map(
    [...totals].map(([sourceId, { sheets, points, highImpact }]) => [
      sourceId,
      { sheets, score: points / sheets, highImpact, highImpactRate: highImpact / sheets },
    ]),
  );
}

/** An average score with one decimal for the locale, such as "5,3"; "—" without a sheet. */
export function formatScore(score: number | null, locale: string): string {
  return score === null
    ? "—"
    : new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score);
}
