import { firstValue } from "@/inbox/params";
import { parseSearch } from "@/inbox/search";
import type { SourceConfig } from "@/packs/schema";
import { TAG_MAX_LENGTH, TAG_PATTERN } from "@/sheets/fields";

/** The languages a source can be written in, as the language filter offers them. */
export const SOURCE_LANGS = ["fr", "en"] as const satisfies readonly SourceConfig["lang"][];
export type SourceLang = (typeof SOURCE_LANGS)[number];

/** The periods of the period filter, on the date the item was kept. Without one, every date is shown. */
export const RETAINED_PERIODS = ["7d", "30d"] as const;
export type RetainedPeriod = (typeof RETAINED_PERIODS)[number];

const PERIOD_DAYS: Record<RetainedPeriod, number> = { "7d": 7, "30d": 30 };
const DAY_MS = 24 * 60 * 60 * 1000;

/** The review filter: `todo` keeps the sheets other members asked the signed-in member to review. */
export const REVIEW_FILTERS = ["todo"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

/** The filters of the Retained page. A missing key means no filter on it. */
export type RetainedFilters = {
  /** One of the pack's axis ids. */
  axis?: string;
  tag?: string;
  /** The language of the item's source. */
  lang?: SourceLang;
  /** Handle of the member who wrote the sheet, in lower case. */
  author?: string;
  period?: RetainedPeriod;
  review?: ReviewFilter;
  /** Words to find in the title, the excerpt or the sheet's summary. */
  q?: string;
};

export type RetainedView = RetainedFilters & { pack?: string; page?: number };

/** What the filters may pick from: the pack's axis ids and the members' handles. */
export type RetainedChoices = { axes: readonly string[]; authors: readonly string[] };

/** An axis id of the pack, or undefined. */
export function parseAxis(value: unknown, axes: readonly string[]): string | undefined {
  return typeof value === "string" && axes.includes(value) ? value : undefined;
}

/** A tag written as a sheet stores it (a lowercase slug), or undefined. */
export function parseTag(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= TAG_MAX_LENGTH && TAG_PATTERN.test(value) ? value : undefined;
}

/** A source language, or undefined. */
export function parseLang(value: unknown): SourceLang | undefined {
  return SOURCE_LANGS.find((lang) => lang === value);
}

/** The handle of a member, in lower case; handles are compared ignoring case. Undefined for anyone else. */
export function parseAuthor(value: unknown, authors: readonly string[]): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const handle = value.toLowerCase();
  return authors.some((author) => author.toLowerCase() === handle) ? handle : undefined;
}

/** A period of the period filter, or undefined. */
export function parsePeriod(value: unknown): RetainedPeriod | undefined {
  return RETAINED_PERIODS.find((period) => period === value);
}

/** A value of the review filter, or undefined. */
export function parseReviewFilter(value: unknown): ReviewFilter | undefined {
  return REVIEW_FILTERS.find((filter) => filter === value);
}

/** The filters of a query string. Unknown, empty or malformed values are left out, as if not given. */
export function parseRetainedFilters(
  query: Record<string, string | string[] | undefined>,
  choices: RetainedChoices,
): RetainedFilters {
  const filters: RetainedFilters = {
    axis: parseAxis(firstValue(query.axis), choices.axes),
    tag: parseTag(firstValue(query.tag)),
    lang: parseLang(firstValue(query.lang)),
    author: parseAuthor(firstValue(query.author), choices.authors),
    period: parsePeriod(firstValue(query.period)),
    review: parseReviewFilter(firstValue(query.review)),
    q: parseSearch(firstValue(query.q)),
  };
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)) as RetainedFilters;
}

/** Whether any filter is set. */
export function hasFilters(filters: RetainedFilters): boolean {
  return Boolean(
    filters.axis || filters.tag || filters.lang || filters.author || filters.period || filters.review || filters.q,
  );
}

/** The earliest decision date the period keeps, counted back from `now`; undefined without a period. */
export function periodStart(period: RetainedPeriod | undefined, now: Date): Date | undefined {
  return period ? new Date(now.getTime() - PERIOD_DAYS[period] * DAY_MS) : undefined;
}

/**
 * Path of the Retained page for a locale and a view. The query string only carries what differs from the
 * default, always in the same order, so one view has one address.
 */
export function retainedPath(locale: string, view: RetainedView = {}): string {
  const query = new URLSearchParams();
  const entries: Array<[string, string | undefined]> = [
    ["pack", view.pack],
    ["axis", view.axis],
    ["tag", view.tag],
    ["lang", view.lang],
    ["author", view.author],
    ["period", view.period],
    ["review", view.review],
    ["q", view.q],
    ["page", view.page && view.page > 1 ? String(view.page) : undefined],
  ];
  for (const [key, value] of entries) {
    if (value) {
      query.set(key, value);
    }
  }
  const suffix = query.size > 0 ? `?${query}` : "";
  return `/${locale}/app/retained${suffix}`;
}

/**
 * The query string as received, written the way `retainedPath` writes one, to compare the two: when they
 * differ, the address holds an empty, unknown or repeated value and the page can send the canonical one.
 */
export function receivedQuery(query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      params.append(key, entry);
    }
  }
  return params.size > 0 ? `?${params}` : "";
}
