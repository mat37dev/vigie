import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { items, sources as sourcesTable, type ItemState } from "@/db/schema";
import type { Pack } from "@/packs/schema";
import { matchItem } from "./filter";

/** The most rows a section of the report lists; the rest is counted. */
export const REFILTER_MAX_ROWS = 50;
const TITLE_MAX = 60;

type Refilterable = Extract<ItemState, "new" | "filtered">;

/** One stored item whose state or axes would change. */
export type RefilterChange = {
  id: number;
  sourceId: string;
  title: string;
  from: Refilterable;
  to: Refilterable;
  axesBefore: string[];
  axesAfter: string[];
};

/**
 * What re-applying the terms, exclusions and axes of a pack would change. `examined` counts the items looked at:
 * those of the pack in state `new` or `filtered`, not added by hand. `axesChanged` lists only the items whose
 * state stays.
 */
export type RefilterPlan = {
  packId: string;
  examined: number;
  becomeNew: RefilterChange[];
  setAside: RefilterChange[];
  axesChanged: RefilterChange[];
};

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

/**
 * Re-evaluate the stored `new` and `filtered` items of a pack against the terms, exclusions and axes of `pack`,
 * and list what would change. Nothing is written. An item a member decided on, one that expired, or one added by hand
 * (it has an author, or belongs to the manual source) is left out. The filter mode is the one of the item's
 * source in the pack files, else the one stored with the source; the exclusions of a source are only in the
 * files, so those of a source removed from them no longer apply. The item's own title and excerpt are matched,
 * with the same function as the collector. Like the collector, a filtered item keeps the axes found in its text.
 */
export async function planRefilter(db: Db, pack: Pack): Promise<RefilterPlan> {
  const packId = pack.config.id;
  const rows = await db
    .select({
      id: items.id,
      sourceId: items.sourceId,
      title: items.title,
      excerpt: items.excerpt,
      state: items.state,
      axes: items.axes,
      storedMode: sourcesTable.filter,
    })
    .from(items)
    .innerJoin(sourcesTable, eq(items.sourceId, sourcesTable.id))
    .where(
      and(
        eq(items.packId, packId),
        inArray(items.state, ["new", "filtered"]),
        isNull(items.addedBy),
        ne(sourcesTable.type, "manual"),
      ),
    )
    .orderBy(asc(items.id));

  const inFiles = new Map(pack.sources.map((source) => [`${packId}/${source.id}`, source]));
  const plan: RefilterPlan = { packId, examined: rows.length, becomeNew: [], setAside: [], axesChanged: [] };
  for (const row of rows) {
    const from = row.state as Refilterable;
    const source = inFiles.get(row.sourceId);
    const { passes, axes } = matchItem(row, pack.config, source?.filter ?? row.storedMode, source?.exclude);
    const to: Refilterable = passes ? "new" : "filtered";
    const change: RefilterChange = {
      id: row.id,
      sourceId: row.sourceId,
      title: row.title,
      from,
      to,
      axesBefore: row.axes,
      axesAfter: axes,
    };
    if (from !== to) {
      (to === "new" ? plan.becomeNew : plan.setAside).push(change);
    } else if (!sameSet(row.axes, axes)) {
      plan.axesChanged.push(change);
    }
  }
  return plan;
}

/**
 * Write a plan, all of it or none. Only the state and the axes are set, and for an item that becomes new the date it
 * entered the inbox, so that an old one leaves its members the full time to sort it: the date of collection, the
 * source, the other sources and the statistics stay as the collection left them. An item whose state is no longer the one
 * the plan saw (a member decided on it meanwhile) is left alone.
 */
export async function applyRefilter(db: Db, plan: RefilterPlan): Promise<void> {
  const changes = [...plan.becomeNew, ...plan.setAside, ...plan.axesChanged];
  if (changes.length === 0) return;
  await db.transaction(async (tx) => {
    for (const change of changes) {
      await tx
        .update(items)
        .set({
          state: change.to,
          axes: change.axesAfter,
          ...(change.from === "filtered" && change.to === "new" ? { inboxSince: sql`now()` } : {}),
        })
        .where(and(eq(items.id, change.id), eq(items.state, change.from)));
    }
  });
}

/** Plan, and write the plan when `apply` is set. Returns the plan either way. */
export async function runRefilter(db: Db, pack: Pack, apply: boolean): Promise<RefilterPlan> {
  const plan = await planRefilter(db, pack);
  if (apply) await applyRefilter(db, plan);
  return plan;
}

function table(headers: string[], rows: string[][]): string[] {
  const lines = [headers, ...rows];
  const widths = headers.map((_, column) => Math.max(...lines.map((line) => line[column].length)));
  return lines.map((line) =>
    line
      .map((cell, column) => (column === line.length - 1 ? cell : cell.padEnd(widths[column])))
      .join("  ")
      .trimEnd(),
  );
}

function shortTitle(title: string): string {
  const flat = title.replace(/\s+/g, " ").trim();
  return flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX - 1).trimEnd()}…` : flat;
}

function axesText(axes: string[]): string {
  return axes.length > 0 ? axes.join(", ") : "-";
}

function section(heading: string, changes: RefilterChange[], withAxes: boolean): string[] {
  const lines = [`${heading} (${changes.length})`];
  if (changes.length === 0) {
    lines.push("  none");
    return lines;
  }
  const shown = changes.slice(0, REFILTER_MAX_ROWS);
  const headers = withAxes ? ["source", "title", "axes"] : ["source", "title"];
  const rows = shown.map((change) => {
    const cells = [change.sourceId, shortTitle(change.title)];
    return withAxes ? [...cells, `${axesText(change.axesBefore)} → ${axesText(change.axesAfter)}`] : cells;
  });
  lines.push(...table(headers, rows));
  if (changes.length > shown.length) lines.push(`… and ${changes.length - shown.length} more`);
  return lines;
}

/**
 * The three lists of changes as plain text, then one summary line; after a dry run, a last line tells how to
 * write the changes.
 */
export function renderRefilter(plan: RefilterPlan, mode: "dry-run" | "applied"): string {
  const applied = mode === "applied";
  const { packId } = plan;
  const lines = [
    ...section("filtered → new", plan.becomeNew, false),
    "",
    ...section("new → filtered", plan.setAside, false),
    "",
    ...section("axes changed", plan.axesChanged, true),
    "",
    `${packId}: ${plan.examined} ${plan.examined === 1 ? "item" : "items"} examined, ` +
      `${plan.becomeNew.length} ${applied ? "became" : "would become"} new, ` +
      `${plan.setAside.length} ${applied ? "were" : "would be"} set aside, ` +
      `${plan.axesChanged.length} ${applied ? "changed" : "would change"} axes`,
  ];
  if (!applied) {
    lines.push(`Nothing was written. To write these changes, run: npm run packs:refilter -- ${packId} --apply`);
  }
  return lines.join("\n");
}

export type RefilterArgs = { ok: true; packId: string; apply: boolean } | { ok: false; message: string };

/** Read the arguments given after `npm run packs:refilter --`: a pack id, and optionally `--apply`. */
export function parseRefilterArgs(argv: string[]): RefilterArgs {
  let packId: string | undefined;
  let apply = false;
  for (const arg of argv) {
    if (arg === "--apply") {
      apply = true;
    } else if (arg.startsWith("-")) {
      return { ok: false, message: `Unknown option "${arg}"` };
    } else if (packId === undefined) {
      packId = arg;
    } else {
      return { ok: false, message: `Unexpected argument "${arg}": give one pack id` };
    }
  }
  if (packId === undefined) return { ok: false, message: "Missing pack id" };
  return { ok: true, packId, apply };
}
