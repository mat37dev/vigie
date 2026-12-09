import type { AxisConfig } from "@/packs/schema";

/** An item kept during the week, as the draft of a digest starts from it. */
export type PrefillItem = { id: number; title: string; axis: string; summary: string; decidedAt: Date | null };

export type AxisGroup = { axis: string; items: PrefillItem[] };

/**
 * The items of the week by axis: the axes in the order of the pack file, then those no longer in it (an item
 * keeps the axis it was kept with), by id. Within an axis, the items stay in the order they were kept.
 */
export function groupByAxis(items: readonly PrefillItem[], axes: readonly Pick<AxisConfig, "id">[]): AxisGroup[] {
  const order = new Map(axes.map((axis, index) => [axis.id, index]));
  const groups = new Map<string, PrefillItem[]>();
  for (const item of items) {
    groups.set(item.axis, [...(groups.get(item.axis) ?? []), item]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || a.localeCompare(b))
    .map(([axis, list]) => ({ axis, items: list }));
}

/** Text with the characters Markdown would read as formatting escaped, on one line. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>#|~!]/g, (character) => `\\${character}`);
}

export type PrefillTexts = {
  /** Shown instead of the items when nothing was kept during the week. */
  empty: string;
};

/**
 * The Markdown body a draft starts from: one heading per axis, then one line per item, its title linking to
 * its public page, followed by its summary. The members rewrite it as they like.
 */
export function prefillBody(
  groups: readonly AxisGroup[],
  { axisName, itemUrl, texts }: { axisName: (axis: string) => string; itemUrl: (id: number) => string; texts: PrefillTexts },
): string {
  if (groups.length === 0) {
    return `${texts.empty}\n`;
  }
  return groups
    .map(({ axis, items }) =>
      [
        `## ${escapeMarkdown(axisName(axis))}`,
        "",
        ...items.map((item) => `- [${escapeMarkdown(item.title)}](${itemUrl(item.id)}): ${escapeMarkdown(item.summary)}`),
      ].join("\n"),
    )
    .join("\n\n")
    .concat("\n");
}

/** The cited items of a new draft, in the order the body lists them. */
export function prefillItemIds(groups: readonly AxisGroup[]): number[] {
  return groups.flatMap((group) => group.items.map((item) => item.id));
}
