import { z } from "zod";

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
  keywords: z.strictObject({ fr: z.array(text), en: z.array(text) }),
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

export const packConfigSchema = z
  .strictObject({
    id: slug,
    name: localized,
    description: localized,
    terms: z.array(text).min(1, "must contain at least one term"),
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
  });

/**
 * Key of the source that holds the items members add by hand, one per pack (`<pack>/manual`). It is created
 * on first use, never written in a pack file, never fetched and never marked removed.
 */
export const MANUAL_SOURCE_KEY = "manual";

const source = z.strictObject({
  id: slug.refine((id) => id !== MANUAL_SOURCE_KEY, `"${MANUAL_SOURCE_KEY}" is reserved for the items added by hand`),
  name: text,
  url: z.url({ protocol: /^https?$/, message: "must be a valid http or https URL" }),
  type: z.literal("rss"),
  lang: z.enum(["fr", "en"]),
  category: z.enum(CATEGORIES),
  method: z.enum(["push", "pull"]),
  owner: githubLogin,
  filter: z.enum(["terms", "all"]).default("terms"),
});

export const sourcesFileSchema = z.strictObject({
  sources: z.array(source).superRefine((sources, ctx) => rejectDuplicateIds(sources, "source", ctx)),
});

export type AxisConfig = z.output<typeof axis>;
export type PackConfig = z.output<typeof packConfigSchema>;
export type KeyDate = z.output<typeof keyDate>;
export type SourceConfig = z.output<typeof source>;
/** The type of a stored source: a feed type of the pack files, or `manual`. */
export type SourceType = SourceConfig["type"] | "manual";
export type Pack = { config: PackConfig; sources: SourceConfig[] };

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
