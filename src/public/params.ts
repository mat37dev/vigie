import { hasLocale } from "next-intl";
import type { ItemFormat } from "@/collect/format";
import { routing } from "@/i18n/routing";
import { localized } from "@/inbox/format";
import { firstValue } from "@/inbox/params";
import type { PackConfig } from "@/packs/schema";
import { parseAxis, parseLang, parseTag, RETAINED_PERIODS, type RetainedFilters } from "@/retained/params";
import type { StatsWindow } from "@/stats/queries";
import { parsePublicSearch } from "./search";

/** The project's repository, where the packs are changed by pull request. */
export const REPOSITORY = "https://github.com/mat37dev/vigie";

/** The address of a pull request of the project. */
export function pullRequestUrl(number: number): string {
  return `${REPOSITORY}/pull/${number}`;
}

/** The periods of the charts of the trends page, in days. */
export const TRENDS_WINDOWS = [7, 30, 90] as const satisfies readonly StatsWindow[];
export const DEFAULT_TRENDS_WINDOW: StatsWindow = 30;

/** The period a trends address asks for; the default one for any other value, so an address cannot make up periods. */
export function parseTrendsWindow(value: string | string[] | undefined): StatsWindow {
  return TRENDS_WINDOWS.find((days) => String(days) === firstValue(value)) ?? DEFAULT_TRENDS_WINDOW;
}

/**
 * The periods of the selection, on the date an item was kept: those of the Retained page, and 90 days, so that each
 * period of the charts has its own.
 */
export const PUBLIC_PERIODS = [...RETAINED_PERIODS, "90d"] as const satisfies readonly `${StatsWindow}d`[];
export type PublicPeriod = (typeof PUBLIC_PERIODS)[number];

/**
 * The filters of a public pack page: those of the Retained page that say something about the items. The
 * author and review filters stay private, so a public address never carries them.
 */
export type PublicFilters = Pick<RetainedFilters, "axis" | "tag" | "lang"> & {
  period?: PublicPeriod;
  /** Words to find in what the selection shows of an item (`matchesPublicSearch`); never in its excerpt. */
  q?: string;
};

export type PublicPackView = PublicFilters & { page?: number };

/** The filters of the official feed on the news page of a pack, and its page. */
export type PublicNewsView = { axis?: string; format?: ItemFormat; page?: number };

/** The tabs of a pack's public pages, in their order. */
export const PACK_TABS = ["news", "selection", "calendar", "digests", "trends", "method", "decision"] as const;
export type PackTab = (typeof PACK_TABS)[number];

/** The tabs a pack shows: the decision has one only once it is written, since its page does not exist before. */
export function packTabs(config: Pick<PackConfig, "decision">): PackTab[] {
  return PACK_TABS.filter((target) => target !== "decision" || config.decision !== undefined);
}

/**
 * The `aria-current` of a pack tab: "page" on the tab of the page shown; "true" when the page sits under that tab
 * without being it (the articles, reached from the digests), so it is not announced as the page itself.
 */
export function tabCurrent(target: PackTab, current: PackTab, opts: { under?: boolean } = {}): "page" | "true" | undefined {
  if (target !== current) {
    return undefined;
  }
  return opts.under ? "true" : "page";
}

/** What the pack's pages put at their top: the pack's question, else its description. */
export function packQuestion(config: PackConfig, locale: string): string {
  return localized(config.question ?? config.description, locale);
}

/** Pack ids are slugs, like the folder names of the pack files. */
const PACK_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PACK_ID_MAX_LENGTH = 100;

/** A pack id as written in an address, or null when it cannot be one. */
export function parsePackId(value: unknown): string | null {
  return typeof value === "string" && value.length <= PACK_ID_MAX_LENGTH && PACK_ID_PATTERN.test(value)
    ? value
    : null;
}

/** The filters of a query string, against the pack's axis ids. Unknown, empty or malformed values are left out. */
export function parsePublicFilters(
  query: Record<string, string | string[] | undefined>,
  axes: readonly string[],
): PublicFilters {
  const filters: PublicFilters = {
    axis: parseAxis(firstValue(query.axis), axes),
    tag: parseTag(firstValue(query.tag)),
    lang: parseLang(firstValue(query.lang)),
    period: PUBLIC_PERIODS.find((period) => period === firstValue(query.period)),
    q: parsePublicSearch(firstValue(query.q)),
  };
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)) as PublicFilters;
}

/** Whether any filter is set. */
export function hasPublicFilters(filters: PublicFilters): boolean {
  return Boolean(filters.axis || filters.tag || filters.lang || filters.period || filters.q);
}

/**
 * The query string of a public pack view, without the leading `?`: only what differs from the default, always
 * in the same order, so one view has one address. Empty for the unfiltered first page.
 */
export function publicPackQuery(view: PublicPackView = {}): string {
  const query = new URLSearchParams();
  const entries: Array<[string, string | undefined]> = [
    ["axis", view.axis],
    ["tag", view.tag],
    ["lang", view.lang],
    ["period", view.period],
    ["q", view.q],
    ["page", view.page && view.page > 1 ? String(view.page) : undefined],
  ];
  for (const [key, value] of entries) {
    if (value) {
      query.set(key, value);
    }
  }
  return query.toString();
}

/** Path of the news page of a pack (its first tab), for a locale and a view of its official feed. */
export function publicPackPath(locale: string, packId: string, view: PublicNewsView = {}): string {
  const query = new URLSearchParams();
  if (view.axis) query.set("axis", view.axis);
  if (view.format) query.set("format", view.format);
  if (view.page && view.page > 1) query.set("page", String(view.page));
  const text = query.toString();
  return `/${locale}/packs/${encodeURIComponent(packId)}${text ? `?${text}` : ""}`;
}

/** Path of the selection of a pack (its retained items), for a locale and a view. */
export function publicSelectionPath(locale: string, packId: string, view: PublicPackView = {}): string {
  const query = publicPackQuery(view);
  return `/${locale}/packs/${encodeURIComponent(packId)}/selection${query ? `?${query}` : ""}`;
}

/** Path of the trends page of a pack, for a locale and a period of its charts; the default period is not written. */
export function publicTrendsPath(locale: string, packId: string, view: { window?: StatsWindow } = {}): string {
  const query = view.window && view.window !== DEFAULT_TRENDS_WINDOW ? `?window=${view.window}` : "";
  return `/${locale}/packs/${encodeURIComponent(packId)}/trends${query}`;
}

/** The filters that only the selection has: an old pack address that carries one was a filtered selection. */
const SELECTION_ONLY = ["tag", "lang", "period"];

/**
 * Where to send an address of the pack page from before the tabs: the selection, with the same query, when the
 * query holds a filter only the selection has (`tag`, `lang`, `period`); null for any other address. `axis` and
 * `page` stay on the news page, which filters its official feed with them.
 */
export function selectionRedirect(pathname: string, search: string): string | null {
  const [, locale, section, packId, ...rest] = pathname.split("/");
  if (rest.length > 0 || section !== "packs" || !locale || !hasLocale(routing.locales, locale) || parsePackId(packId) === null) {
    return null;
  }
  const query = new URLSearchParams(search);
  if (!SELECTION_ONLY.some((key) => query.has(key))) return null;
  return `/${locale}/packs/${packId}/selection?${query.toString()}`;
}

/** Path of the public page of a retained item, for a locale. */
export function publicItemPath(locale: string, itemId: number): string {
  return `/${locale}/items/${itemId}`;
}

/** Path of the public method page of a pack (its question, axes and sources), for a locale. */
export function publicMethodPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/method`;
}

/** Path of the public decision page of a pack, for a locale; it exists only when the pack has a decision. */
export function publicDecisionPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/decision`;
}

/** Path of the public key dates page of a pack, for a locale. */
export function publicCalendarPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/calendar`;
}

/**
 * Path of the iCalendar feed of a pack's key dates, with its labels in the locale. It ends in `.ics`, so the
 * proxy leaves it alone, like the other files, and calendar apps recognise it.
 */
export function publicCalendarFeedPath(locale: string, packId: string): string {
  return `/${locale}/packs/${encodeURIComponent(packId)}/calendar.ics`;
}

/** Path of the home page, for a locale. */
export function publicHomePath(locale: string): string {
  return `/${locale}`;
}

/** The method page shared by every pack: the watch cycle, the official feed and the reliability grid. */
export function publicSiteMethodPath(locale: string): string {
  return `/${locale}/method`;
}

/**
 * Path of the RSS feed of a pack, or of one of its axes, with its links in the locale. Like the calendar feed, it
 * ends in a file extension, so the proxy leaves it alone.
 */
export function publicFeedPath(locale: string, packId: string, axis?: string): string {
  const query = axis ? `?${new URLSearchParams({ axis })}` : "";
  return `/${locale}/packs/${encodeURIComponent(packId)}/feed.xml${query}`;
}

/** Path of the RSS feed of the whole site, with its links in the locale. */
export function publicSiteFeedPath(locale: string): string {
  return `/${locale}/feed.xml`;
}
