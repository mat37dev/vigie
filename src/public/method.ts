import type { ReadjustmentEntry } from "@/components/readjustment-list";
import { localized } from "@/inbox/format";
import { CATEGORIES, type SourceConfig } from "@/packs/schema";
import { retentionRate } from "@/sources/decisions";
import { REMOVED_WINDOW_DAYS, type ReadjustmentLogEntry, type RemovedSource } from "@/sources/readjustment-log";
import { formatKeyDate } from "./calendar";
import { pullRequestUrl } from "./params";
import type { PublicSource } from "./queries";

type Category = SourceConfig["category"];

export type PublicSourceGroups = {
  /** The sources still in the pack, by category in the order of the pack files; empty categories are left out. */
  categories: Array<{ category: Category; sources: PublicSource[] }>;
  /** The sources taken out of the pack, the latest removal first. */
  removed: PublicSource[];
};

/**
 * Sorts the sources of a pack for its method page. The source of the items added by hand always counts as a
 * search, whatever is stored, and comes last in it: it is not a feed, so it should not sit among them by name.
 */
export function groupPublicSources(sources: readonly PublicSource[]): PublicSourceGroups {
  const removed = sources
    .filter((source) => source.removedAt !== null && !source.manual)
    .sort((a, b) => (b.removedAt?.getTime() ?? 0) - (a.removedAt?.getTime() ?? 0));
  const current = sources.filter((source) => source.removedAt === null || source.manual);

  const categories = CATEGORIES.map((category) => ({
    category,
    sources: [
      ...current.filter((source) => !source.manual && source.category === category),
      ...(category === "search" ? current.filter((source) => source.manual) : []),
    ],
  })).filter((group) => group.sources.length > 0);

  return { categories, removed };
}

/** A retention rate as a whole percentage for the locale, such as "25 %"; "—" when nothing has been sorted. */
export function formatRate(rate: number | null, locale: string): string {
  return rate === null ? "—" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(rate);
}

/**
 * The keywords of an axis in short: how many distinct ones there are in both languages, and a few examples,
 * those of the page's language first. Every keyword is tested on every item, whatever its language, so both
 * lists count; the full lists live in the pack files.
 */
export function axisKeywords(
  keywords: { fr: string[]; en: string[] },
  locale: string,
  max = 5,
): { count: number; examples: string[]; more: number } {
  const ordered = locale === "en" ? [...keywords.en, ...keywords.fr] : [...keywords.fr, ...keywords.en];
  // Matching ignores case, so "LWC" and "lwc" are one keyword; the first spelling met is kept.
  const seen = new Set<string>();
  const unique = ordered.filter((keyword) => {
    const key = keyword.toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  // A final `*` matches any ending in the pack files; readers see it as an ellipsis, "agent…".
  const examples = unique.slice(0, max).map((keyword) => keyword.replace(/\*$/, "…"));
  return { count: unique.length, examples, more: unique.length - examples.length };
}

/** The messages of the method page that the log uses. */
type Translate = (
  key: "counts" | "pullRequest" | "removedRate" | "removedSilent" | "removedUnsorted" | "sourcesAdded" | "sourcesRemoved",
  values: Record<string, string | number>,
) => string;

/** A `YYYY-MM-DD` day for the locale, such as "Dec 15, 2026". */
export function formatDay(day: string, locale: string): string {
  return formatKeyDate({ start: day, end: day }, locale);
}

/**
 * What a removed source gave in its last days, in words. There is a rate only when members sorted something: a
 * source that gave nothing, or whose items nobody sorted, must not read as "0 %".
 */
function removedDetail(source: RemovedSource, locale: string, t: Translate): string {
  const days = REMOVED_WINDOW_DAYS;
  const { retained, sorted } = source;
  const rate = retentionRate({ retained, discarded: sorted - retained });
  if (rate === null) {
    return t(source.collected ? "removedUnsorted" : "removedSilent", { days });
  }
  return t("removedRate", { days, rate: formatRate(rate, locale), counts: t("counts", { retained, sorted }) });
}

/** The log of the readjustments in the words of the method page. */
export function readjustmentEntries(
  log: readonly ReadjustmentLogEntry[],
  locale: string,
  t: Translate,
): ReadjustmentEntry[] {
  return log.map(({ day, notes, added, removed }) => {
    const changes: ReadjustmentEntry["changes"] = [
      { kind: "added", label: t("sourcesAdded", { count: added.length }), sources: added.map(({ id, name }) => ({ id, name })) },
      {
        kind: "removed",
        label: t("sourcesRemoved", { count: removed.length }),
        sources: removed.map((source) => ({ id: source.id, name: source.name, detail: removedDetail(source, locale, t) })),
      },
    ];
    return {
      day,
      dateLabel: formatDay(day, locale),
      notes: notes.map(({ pr, summary }) => ({
        pr,
        summary: localized(summary, locale),
        href: pullRequestUrl(pr),
        linkText: t("pullRequest", { number: String(pr) }),
      })),
      changes: changes.filter((change) => change.sources.length > 0),
    };
  });
}
