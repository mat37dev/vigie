import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { lockItems } from "@/db/item-lock";
import { items, sources } from "@/db/schema";
import { detectLang, type Lang } from "./language";
import { REPORT_MAX_ROWS, shortTitle, table } from "./text-table";

/** One stored item whose language would change. */
export type RelangChange = { id: number; sourceId: string; title: string; from: Lang; to: Lang };

export type RelangPlan = {
  /** The items looked at: all those a collection stored, in every state. */
  examined: number;
  /** Those whose text does not tell the language. */
  undecided: number;
  changes: RelangChange[];
};

/**
 * Read the language of the stored items again, in every pack, and list what would change. Nothing is written. An item
 * added by hand is left out: a member chose its language. Like the collector, an item whose text does not tell takes
 * the language of its source, unless it has no excerpt: the excerpt is deleted with time, and it may be what told the
 * language when the item was collected. `itemIds` limits the reading to some items.
 */
export async function planRelang(db: Db, itemIds?: readonly number[]): Promise<RelangPlan> {
  const rows = await db
    .select({
      id: items.id,
      sourceId: items.sourceId,
      title: items.title,
      excerpt: items.excerpt,
      lang: items.lang,
      sourceLang: sources.lang,
    })
    .from(items)
    .innerJoin(sources, eq(items.sourceId, sources.id))
    .where(
      and(
        // The account of the member may be gone: the source tells it too.
        isNull(items.addedBy),
        ne(sources.type, "manual"),
        // One parameter, however many ids there are.
        itemIds && sql`${items.id} = any(${`{${itemIds.join(",")}}`}::int[])`,
      ),
    )
    .orderBy(asc(items.id));

  const plan: RelangPlan = { examined: rows.length, undecided: 0, changes: [] };
  for (const { id, sourceId, title, excerpt, lang, sourceLang } of rows) {
    const found = detectLang({ title, excerpt });
    if (found === null) plan.undecided += 1;
    const to = found ?? (excerpt === "" ? lang : sourceLang);
    if (to !== lang) plan.changes.push({ id, sourceId, title, from: lang, to });
  }
  return plan;
}

/**
 * Plan, and write the plan when `apply` is set, all of it or none. Only the language is written. The items to change
 * are locked, in the order of every other write, then read again: a collection or a member may have given one of them
 * another text or another language meanwhile. Returns what was, or would be, changed.
 */
export async function runRelang(db: Db, apply: boolean): Promise<RelangPlan> {
  const plan = await planRelang(db);
  if (!apply || plan.changes.length === 0) return plan;
  return db.transaction(async (tx) => {
    const itemIds = plan.changes.map((change) => change.id);
    await lockItems(tx, itemIds);
    const { changes } = await planRelang(tx, itemIds);
    for (const lang of ["fr", "en"] as const) {
      const changed = changes.filter((change) => change.to === lang).map((change) => change.id);
      const CHUNK = 1000;
      for (let start = 0; start < changed.length; start += CHUNK) {
        await tx.update(items).set({ lang }).where(inArray(items.id, changed.slice(start, start + CHUNK)));
      }
    }
    return { ...plan, changes };
  });
}

function section(from: Lang, to: Lang, all: RelangChange[]): string[] {
  const changes = all.filter((change) => change.from === from && change.to === to);
  const lines = [`${from} → ${to} (${changes.length})`];
  if (changes.length === 0) return [...lines, "  none"];
  const shown = changes.slice(0, REPORT_MAX_ROWS);
  lines.push(...table(["source", "title"], shown.map((change) => [change.sourceId, shortTitle(change.title)])));
  if (changes.length > shown.length) lines.push(`… and ${changes.length - shown.length} more`);
  return lines;
}

/** The changes as plain text, then one summary line, and how to write after a dry run. */
export function renderRelang(plan: RelangPlan, mode: "dry-run" | "applied"): string {
  const applied = mode === "applied";
  const { examined, undecided, changes } = plan;
  const lines = [
    ...section("en", "fr", changes),
    "",
    ...section("fr", "en", changes),
    "",
    `${examined} ${examined === 1 ? "item" : "items"} examined, ` +
      `${changes.length} ${applied ? "changed" : "would change"} language, ` +
      `${undecided} whose text does not tell`,
  ];
  if (!applied) lines.push("Nothing was written. To write these changes, run: npm run items:relang -- --apply");
  return lines.join("\n");
}

export type RelangArgs = { ok: true; apply: boolean } | { ok: false; message: string };

/** Read the arguments given after `npm run items:relang --`: optionally `--apply`, nothing else. */
export function parseRelangArgs(argv: string[]): RelangArgs {
  const unknown = argv.find((arg) => arg !== "--apply");
  if (unknown !== undefined) return { ok: false, message: `Unexpected argument "${unknown}"` };
  return { ok: true, apply: argv.length > 0 };
}
