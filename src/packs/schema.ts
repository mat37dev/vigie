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

export const packConfigSchema = z.strictObject({
  id: slug,
  name: localized,
  description: localized,
  terms: z.array(text).min(1, "must contain at least one term"),
  axes: z.array(axis).superRefine((axes, ctx) => rejectDuplicateIds(axes, "axis", ctx)),
  tags: z.array(text).default([]),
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
export type SourceConfig = z.output<typeof source>;
/** The type of a stored source: a feed type of the pack files, or `manual`. */
export type SourceType = SourceConfig["type"] | "manual";
export type Pack = { config: PackConfig; sources: SourceConfig[] };

export class PackError extends Error {
  /** Path of the offending file, relative to the packs directory, with forward slashes. */
  readonly file: string;

  constructor(file: string, message: string) {
    super(message);
    this.name = "PackError";
    this.file = file;
  }
}
