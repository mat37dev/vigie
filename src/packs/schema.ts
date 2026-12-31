import { z } from "zod";
import { evidenceKey, parseEvidence } from "@/decision/evidence";

export const CATEGORIES = [
  "press",
  "experts",
  "video-podcast",
  "events",
  "communities",
  "official",
  "search",
] as const;

const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be lowercase letters and digits separated by single hyphens");

const text = z.string().trim().min(1, "must not be empty");

const localized = z.strictObject({ fr: text, en: text });

/**
 * A pack term or axis keyword. A `*` only works as the last character (`agent*`): anywhere else it would be
 * read as a plain character and the term would silently never match, so it is refused.
 */
const term = text.refine((value) => {
  const stem = value.endsWith("*") ? value.slice(0, -1) : value;
  return !stem.includes("*") && stem.trim() !== "";
}, "a * only works at the end of a term, after at least one letter: write each form in full");

// GitHub login rules: alphanumeric and single hyphens, no leading or trailing hyphen, 1-39 characters.
export const githubLogin = z
  .string()
  .regex(
    /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i,
    "must be a GitHub login (alphanumeric and single hyphens, 1 to 39 characters)",
  );

function rejectDuplicateIds(items: { id: string }[], list: string, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.id)) {
      ctx.addIssue({
        code: "custom",
        path: [index, "id"],
        message: `duplicate ${list} id "${item.id}"`,
      });
    }
    seen.add(item.id);
  });
}

const axis = z.strictObject({
  id: slug,
  name: localized,
  keywords: z.strictObject({ fr: z.array(term), en: z.array(term) }),
  queries: z.array(text).default([]),
});

/** A calendar day as written in the pack files, `YYYY-MM-DD`; the check rejects days that do not exist. */
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date written YYYY-MM-DD")
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }, "is not a real date");

/**
 * A key date of the watch: one day (`date`), or several (`start` and `end`, both included). It is kept as
 * written, so the copy in the database mirrors the file; `keyDateDays` reads both forms.
 */
const keyDate = z
  .strictObject({
    id: slug,
    date: isoDay.optional(),
    start: isoDay.optional(),
    end: isoDay.optional(),
    label: localized,
    link: z.url({ protocol: /^https?$/, message: "must be a valid http or https URL" }).optional(),
    axis: slug.optional(),
  })
  .superRefine((entry, ctx) => {
    const range = entry.start !== undefined || entry.end !== undefined;
    if (entry.date !== undefined && range) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "use either date, or start and end, not both" });
    } else if (entry.date === undefined && !range) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "a date, or start and end, is required" });
    } else if (range && entry.start === undefined) {
      ctx.addIssue({ code: "custom", path: ["start"], message: "is required with end" });
    } else if (range && entry.end === undefined) {
      ctx.addIssue({ code: "custom", path: ["end"], message: "is required with start" });
    } else if (entry.start !== undefined && entry.end !== undefined && entry.end < entry.start) {
      // Both are YYYY-MM-DD, so comparing the strings compares the days.
      ctx.addIssue({ code: "custom", path: ["end"], message: `must be on or after start (${entry.start})` });
    }
  });

const PULL_REQUEST_NUMBER = "must be a pull request number, such as 113";

/** One readjustment of the pack: the day its pull request was merged, its number and what it changed. */
const readjustment = z.strictObject({
  date: isoDay,
  pr: z.number(PULL_REQUEST_NUMBER).int(PULL_REQUEST_NUMBER).positive(PULL_REQUEST_NUMBER),
  summary: localized,
});

export const DECISION_STATUSES = ["draft", "final"] as const;

const EVIDENCE_ADDRESS =
  "must be the address of a kept item, such as /fr/items/12, or of a published article of the pack, such as /fr/packs/<pack>/articles/<slug>";

/**
 * What the watch concludes, shown on the decision page. The evidence is kept as written: whether each address
 * still leads to a public page is only known with the database, see `resolveEvidence`.
 */
const decision = z
  .strictObject({
    status: z.enum(DECISION_STATUSES, 'must be "draft" or "final"'),
    /** The day the decision was made, or the draft last changed. */
    date: isoDay,
    /** Markdown, rendered without raw HTML like the articles. */
    text: localized,
    evidence: z
      .array(z.string(EVIDENCE_ADDRESS).trim())
      .superRefine((links, ctx) => {
        const seen = new Set<string>();
        links.forEach((link, index) => {
          const target = parseEvidence(link);
          if (target === null) {
            ctx.addIssue({ code: "custom", path: [index], message: EVIDENCE_ADDRESS });
            return;
          }
          const key = evidenceKey(target);
          if (seen.has(key)) {
            ctx.addIssue({ code: "custom", path: [index], message: "is already in the list" });
          }
          seen.add(key);
        });
      })
      .default([]),
  })
  .superRefine((entry, ctx) => {
    if (entry.status === "final" && entry.evidence.length === 0) {
      ctx.addIssue({ code: "custom", path: ["evidence"], message: "a final decision needs at least one item or article" });
    }
  });

export const packConfigSchema = z
  .strictObject({
    id: slug,
    name: localized,
    description: localized,
    /** The question the watch answers, shown at the top of the pack's pages; the description stands in without it. */
    question: localized.optional(),
    /** The day the sources were last readjusted, updated by the readjustment pull request. */
    readjusted: isoDay.optional(),
    /** Why the sources changed, for the log of the method page; optional for the same reason as `dates`. */
    readjustments: z
      .array(readjustment)
      .superRefine((entries, ctx) => {
        const seen = new Set<number>();
        entries.forEach((entry, index) => {
          if (seen.has(entry.pr)) {
            ctx.addIssue({ code: "custom", path: [index, "pr"], message: `duplicate pull request ${entry.pr}` });
          }
          seen.add(entry.pr);
        });
      })
      .optional(),
    /** What the watch concludes, on the pack's decision page; the page and its tab show only once it is written. */
    decision: decision.optional(),
    terms: z.array(term).min(1, "must contain at least one term"),
    /** Terms that reject an entry of any source, even one that matches; optional for the same reason as `dates`. */
    exclude: z.array(term).optional(),
    axes: z.array(axis).superRefine((axes, ctx) => rejectDuplicateIds(axes, "axis", ctx)),
    tags: z.array(text).default([]),
    // Optional rather than defaulted: the packs copied into the database before this field existed have none.
    dates: z.array(keyDate).superRefine((dates, ctx) => rejectDuplicateIds(dates, "date", ctx)).optional(),
  })
  .superRefine((config, ctx) => {
    const axes = new Set(config.axes.map((entry) => entry.id));
    config.dates?.forEach((entry, index) => {
      if (entry.axis !== undefined && !axes.has(entry.axis)) {
        ctx.addIssue({
          code: "custom",
          path: ["dates", index, "axis"],
          message: `unknown axis "${entry.axis}", must be one of the pack axes`,
        });
      }
    });
    config.decision?.evidence.forEach((link, index) => {
      const target = parseEvidence(link);
      if (target?.kind === "article" && target.packId !== config.id) {
        ctx.addIssue({
          code: "custom",
          path: ["decision", "evidence", index],
          message: `is an article of the pack "${target.packId}", not of this one`,
        });
      }
    });
  });

/**
 * Key of the source that holds the items members add by hand, one per pack (`<pack>/manual`). It is created
 * on first use, never written in a pack file, never fetched and never marked removed.
 */
export const MANUAL_SOURCE_KEY = "manual";

/** Fields every source has, whatever its type. */
const sourceBase = {
  id: slug.refine((id) => id !== MANUAL_SOURCE_KEY, `"${MANUAL_SOURCE_KEY}" is reserved for the items added by hand`),
  name: text,
  lang: z.enum(["fr", "en"]),
  category: z.enum(CATEGORIES),
  method: z.enum(["push", "pull"]),
  owner: githubLogin,
  filter: z.enum(["terms", "all"]).default("terms"),
  /** Terms that reject an entry of this source, on top of those of the pack. Read from the files, never stored. */
  exclude: z.array(term).optional(),
  /** Whether the items of the source go to the pack's official feed; see `showcaseOf` for the default. */
  showcase: z.boolean().optional(),
};

const rssSource = z.strictObject({
  ...sourceBase,
  type: z.literal("rss"),
  url: z.url({ protocol: /^https?$/, message: "must be a valid http or https URL" }),
});

export const DEFAULT_SEC_FORMS = ["8-K", "10-Q", "10-K"];

/**
 * The filings of one company with the US regulator. The company is its CIK, written with or without its
 * leading zeros (YAML reads an unquoted `0001108524` as the number 1108524), and kept as 10 digits. There is
 * no `url`: the address is built from the CIK, so the two cannot disagree.
 */
const secFilingsSource = z.strictObject({
  ...sourceBase,
  type: z.literal("sec-filings"),
  cik: z
    .union([z.string(), z.number()], { error: "must be a CIK: 1 to 10 digits, such as 0001108524" })
    .transform((value) => String(value).trim())
    .refine((value) => /^\d{1,10}$/.test(value) && Number(value) > 0, "must be a CIK: 1 to 10 digits, such as 0001108524")
    .transform((value) => value.padStart(10, "0")),
  forms: z
    .array(text)
    .min(1, "must contain at least one form")
    .superRefine((forms, ctx) => {
      const seen = new Set<string>();
      forms.forEach((form, index) => {
        const key = form.toUpperCase();
        if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index], message: `duplicate form "${form}"` });
        seen.add(key);
      });
    })
    .default(DEFAULT_SEC_FORMS),
});

export const DEFAULT_STOCK_MOVE_THRESHOLD = 5;

/**
 * The daily close of one share listed in the US: a day whose close moved by `threshold` percent or more from
 * the previous close becomes an item. There is no `url`: the quote address is built from the symbol.
 */
const stockMoveSource = z.strictObject({
  ...sourceBase,
  type: z.literal("stock-move"),
  symbol: z
    .string("must be a US ticker in capitals, such as CRM or BRK-B")
    .max(12, "must be a US ticker in capitals, such as CRM or BRK-B")
    .regex(/^[A-Z0-9]+([.-][A-Z0-9]+)*$/, "must be a US ticker in capitals, such as CRM or BRK-B"),
  threshold: z
    .number("must be a percentage, more than 0 and at most 50")
    .gt(0, "must be a percentage, more than 0 and at most 50")
    .lte(50, "must be a percentage, more than 0 and at most 50")
    .default(DEFAULT_STOCK_MOVE_THRESHOLD),
});

/**
 * A search of the Hacker News stories, read from the official search service (Algolia). There is no `url`:
 * the address is built from the query and the minimum points.
 */
const hnSearchSource = z.strictObject({
  ...sourceBase,
  type: z.literal("hn-search"),
  query: z
    .string("must be the text to search, such as Figma or \"web design\"")
    .trim()
    .min(1, "must be the text to search, such as Figma or \"web design\"")
    .max(200, "must be at most 200 characters"),
  points: z
    .number("must be a whole number of points, 0 or more")
    .int("must be a whole number of points, 0 or more")
    .min(0, "must be a whole number of points, 0 or more")
    .optional(),
});

export const SOURCE_TYPES = ["rss", "sec-filings", "stock-move", "hn-search"] as const;

const source = z.discriminatedUnion("type", [rssSource, secFilingsSource, stockMoveSource, hnSearchSource], {
  // Without this, an unknown or missing type reads "Invalid input".
  error: (issue) =>
    issue.code === "invalid_union" ? `must be one of ${SOURCE_TYPES.map((type) => `"${type}"`).join(", ")}` : undefined,
});

export const sourcesFileSchema = z.strictObject({
  sources: z.array(source).superRefine((sources, ctx) => rejectDuplicateIds(sources, "source", ctx)),
});

export type AxisConfig = z.output<typeof axis>;
export type PackConfig = z.output<typeof packConfigSchema>;
export type KeyDate = z.output<typeof keyDate>;
export type Readjustment = z.output<typeof readjustment>;
export type Decision = z.output<typeof decision>;
export type SourceConfig = z.output<typeof source>;
export type RssSourceConfig = Extract<SourceConfig, { type: "rss" }>;
export type SecFilingsSourceConfig = Extract<SourceConfig, { type: "sec-filings" }>;
export type StockMoveSourceConfig = Extract<SourceConfig, { type: "stock-move" }>;
export type HnSearchSourceConfig = Extract<SourceConfig, { type: "hn-search" }>;
/** The type of a stored source: a source type of the pack files, or `manual`. */
export type SourceType = SourceConfig["type"] | "manual";
export type Pack = { config: PackConfig; sources: SourceConfig[] };

/** Submissions index of a company on the regulator's data service; `cik` has its 10 digits. */
export function secSubmissionsUrl(cik: string): string {
  return `https://data.sec.gov/submissions/CIK${cik}.json`;
}

/** Daily prices of a share over the last month, from Yahoo Finance's chart service (free, no key). */
export function stockChartUrl(symbol: string): string {
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`;
}

/**
 * The newest Hacker News stories matching a query, from the official search service (free, no key). Typo
 * tolerance is off, so `Figma` does not also find `Sigma`; the advanced syntax reads `"…"` as an exact phrase.
 */
export function hnSearchUrl(query: string, points?: number): string {
  const params = new URLSearchParams({
    query,
    tags: "story",
    hitsPerPage: "50",
    typoTolerance: "false",
    advancedSyntax: "true",
  });
  if (points !== undefined && points > 0) params.set("numericFilters", `points>=${points}`);
  return `https://hn.algolia.com/api/v1/search_by_date?${params}`;
}

/** The address a source is read from: the `url` of a feed, or the one built from the other fields. */
export function sourceAddress(source: SourceConfig): string {
  switch (source.type) {
    case "rss":
      return source.url;
    case "sec-filings":
      return secSubmissionsUrl(source.cik);
    case "stock-move":
      return stockChartUrl(source.symbol);
    case "hn-search":
      return hnSearchUrl(source.query, source.points);
  }
}

/**
 * Whether the items of a source appear in the official feed of its pack, published as they arrive, before any
 * sorting: what the file says, else only the official sources.
 */
export function showcaseOf(source: SourceConfig): boolean {
  return source.showcase ?? source.category === "official";
}

/** The first and last day of a key date, both included, as `YYYY-MM-DD`; the same day twice for a one-day date. */
export function keyDateDays(entry: KeyDate): { start: string; end: string } {
  // The schema guarantees either `date`, or `start` and `end`.
  const start = entry.date ?? entry.start ?? "";
  return { start, end: entry.date ?? entry.end ?? start };
}

export class PackError extends Error {
  /** Path of the offending file, relative to the packs directory, with forward slashes. */
  readonly file: string;

  constructor(file: string, message: string) {
    super(message);
    this.name = "PackError";
    this.file = file;
  }
}
