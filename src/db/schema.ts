import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { ARTICLE_BODY_MAX_LENGTH, ARTICLE_LANGS, ARTICLE_SLUG_MAX_LENGTH, ARTICLE_STATES } from "@/articles/fields";
import type { ItemFormat } from "@/collect/format";
import { DIGEST_BODY_MAX_LENGTH, DIGEST_LANGS, DIGEST_STATES } from "@/digests/fields";
import { DISCARD_REASONS } from "@/inbox/reasons";
import type { PackConfig, SourceConfig, SourceType } from "@/packs/schema";
import { REVIEW_NOTE_MAX_LENGTH } from "@/reviews/fields";
import { user } from "./auth-schema";

/**
 * `new`: in the inbox. `filtered`: set aside by the terms at collection. `discarded`, `retained`: sorted by a member.
 * `expired`: left the inbox because nobody sorted it in time, which is no judgement on it.
 */
export const ITEM_STATES = ["new", "filtered", "discarded", "retained", "expired"] as const;
export type ItemState = (typeof ITEM_STATES)[number];

export const SHEET_LANGS = ["fr", "en"] as const;
export type SheetLang = (typeof SHEET_LANGS)[number];

export const IMPACTS = ["low", "medium", "high"] as const;
export type Impact = (typeof IMPACTS)[number];

/** `postponed`: the site asked to be tried again later (`Retry-After`), which is neither a reading nor a failure. */
export const SOURCE_STATUSES = ["ok", "error", "postponed"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const packs = pgTable("packs", {
  id: text("id").primaryKey(),
  config: jsonb("config").$type<PackConfig>().notNull(),
  syncedAt: timestamptz("synced_at").notNull().defaultNow(),
  /**
   * When the pack left the pack files; null while it is in them. An archived pack keeps its data and its public
   * pages, is no longer collected and leaves the private area. It comes back if its folder returns.
   */
  archivedAt: timestamptz("archived_at"),
});

export const sources = pgTable("sources", {
  /** `<pack>/<source>` */
  id: text("id").primaryKey(),
  packId: text("pack_id")
    .notNull()
    .references(() => packs.id),
  key: text("key").notNull(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  /** A source type from the pack files, or `manual` for the source of the items added by hand. */
  type: text("type").$type<SourceType>().notNull(),
  lang: text("lang").$type<SourceConfig["lang"]>().notNull(),
  category: text("category").$type<SourceConfig["category"]>().notNull(),
  method: text("method").$type<SourceConfig["method"]>().notNull(),
  owner: text("owner").notNull(),
  filter: text("filter").$type<SourceConfig["filter"]>().notNull(),
  /** Whether the source's items go to the pack's official feed (`showcaseOf`); false for the items added by hand. */
  showcase: boolean("showcase").notNull().default(false),
  firstSeenAt: timestamptz("first_seen_at").notNull().defaultNow(),
  removedAt: timestamptz("removed_at"),
  lastRunAt: timestamptz("last_run_at"),
  lastSuccessAt: timestamptz("last_success_at"),
  lastStatus: text("last_status", { enum: SOURCE_STATUSES }),
  lastError: text("last_error"),
  /**
   * Attempts since the last success, none of which read the source: failed, or postponed by its site. From a number
   * of them on, the attempts are spaced (`isResting`).
   */
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  /** After a `postponed` attempt, when the source may be tried again (`isPostponed`); null after any other. */
  retryAt: timestamptz("retry_at"),
  // The version of the last answer whose items were stored, as its site names it, to ask only for what changed.
  etag: text("etag"),
  lastModified: text("last_modified"),
  /** What that answer was read with (`readingKey`): the version is only sent back while it is the same. */
  readingKey: text("reading_key"),
});

export const items = pgTable(
  "items",
  {
    id: serial("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id),
    sourceId: text("source_id")
      .notNull()
      .references(() => sources.id),
    url: text("url").notNull(),
    urlHash: text("url_hash").notNull(),
    title: text("title").notNull(),
    /**
     * Short excerpt from the feed (max 500 characters), blanked when the item expires and some time after it is
     * discarded (`src/collect/tidy.ts`). Private: never rendered publicly.
     */
    excerpt: text("excerpt").notNull(),
    lang: text("lang").$type<SourceConfig["lang"]>().notNull(),
    publishedAt: timestamptz("published_at"),
    collectedAt: timestamptz("collected_at").notNull().defaultNow(),
    state: text("state", { enum: ITEM_STATES }).notNull().default("new"),
    axes: text("axes").array().notNull().default(sql`'{}'::text[]`),
    /**
     * The pack terms found in the title or the excerpt, as the pack writes them and in its order, each once. They
     * are recorded whatever the source's filter and even when an exclusion rejects the item; empty when none was
     * found. Null when nobody looked: an item added by hand, or stored before the terms were recorded. Private,
     * like the reason below.
     */
    matchedTerms: text("matched_terms").array(),
    /**
     * The ids of the other sources that returned the same link after the item was stored, each once. It is what
     * tells a duplicate (a link the pack already had from another source) from an entry already known.
     */
    alsoSeenIn: text("also_seen_in").array().notNull().default(sql`'{}'::text[]`),
    /**
     * When the item last came back to the inbox (put back by a member, or let in by new terms), which starts its wait
     * again; null while it has been there since its collection. `collected_at` does not move: the statistics and
     * the order of the lists go by it.
     */
    inboxSince: timestamptz("inbox_since"),
    /** The member who kept or discarded the item; null for an expired one. */
    decidedBy: text("decided_by"),
    /** When the item was kept, discarded, or expired. */
    decidedAt: timestamptz("decided_at"),
    /** Why the member discarded the item, when they said so; null in any other state. */
    discardReason: text("discard_reason", { enum: DISCARD_REASONS }),
    /** Name of the source typed by the member who added the item by hand, shown instead of the source's. */
    sourceLabel: text("source_label"),
    /** The member who added the item by hand; null for a collected item, or once the account is deleted. */
    addedBy: text("added_by").references(() => user.id, { onDelete: "set null" }),
    /** What kind of content the link is (article, video, podcast…), read from the feed and the link at collection. */
    format: text("format").$type<ItemFormat>().notNull().default("article"),
  },
  (table) => [
    unique("items_pack_id_url_hash_unique").on(table.packId, table.urlHash),
    index("items_pack_id_state_idx").on(table.packId, table.state),
    // Below, an index that gives an order has the directions and the place of the nulls of its query, or Postgres
    // would not use it. `desc()` puts the nulls last here but first in a query, hence `nullsFirst()` on the ids.

    // The windows of the statistics, and the first item of a pack.
    index("items_pack_id_collected_at_idx").on(table.packId, table.collectedAt),
    // The lists of retained items and the feed, the latest decision first.
    index("items_retained_pack_id_decided_at_idx")
      .on(table.packId, table.decidedAt.desc().nullsLast(), table.id.desc().nullsFirst())
      .where(sql`${table.state} = 'retained'`),
    // The official feed and the inbox, the latest publication first.
    index("items_pack_id_shown_at_idx").on(
      table.packId,
      sql`coalesce(${table.publishedAt}, ${table.collectedAt}) desc`,
      table.id.desc().nullsFirst(),
    ),
    // What a member sorted each day of the week, and their last discard.
    index("items_decided_by_decided_at_idx").on(table.decidedBy, table.decidedAt),
    // The purge of the filtered items.
    index("items_filtered_collected_at_idx").on(table.collectedAt).where(sql`${table.state} = 'filtered'`),
    check("items_state_check", sql`${table.state} in ('new', 'filtered', 'discarded', 'retained', 'expired')`),
    check(
      "items_discard_reason_check",
      sql`${table.discardReason} in ('off-topic', 'redundant', 'shallow', 'outdated')`,
    ),
    check(
      "items_format_check",
      sql`${table.format} in ('article', 'video', 'podcast', 'release', 'filing', 'market')`,
    ),
  ],
);

/** Which member has read which item. Each member has their own status; a row means read. */
export const itemReads = pgTable(
  "item_reads",
  {
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    readAt: timestamptz("read_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.itemId] }),
    // The cascade that follows the deletion of an item: the primary key starts with the member.
    index("item_reads_item_id_idx").on(table.itemId),
  ],
);

/**
 * The items a member last marked read at once with "Mark these as read", so the inbox can offer an undo for a
 * while, as it does for a discard. Only the items that were unread then are listed, so the undo restores
 * exactly the state before. A member keeps at most one batch per pack: a new one replaces the previous.
 */
export const readBatches = pgTable(
  "read_batches",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id),
    itemIds: integer("item_ids").array().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [index("read_batches_user_id_pack_id_idx").on(table.userId, table.packId)],
);

/**
 * The items drawn each week among those the filter set aside, for the members to look at. One row per item drawn,
 * written once and kept for good: the row of a rescued item is a miss of the filter, and the reviewed rows say how
 * many items were looked at. It outlives the item, which is deleted after a while when nobody rescued it.
 */
export const filterSamples = pgTable(
  "filter_samples",
  {
    id: serial("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id),
    /** The Monday of the week of the sample, in Paris time (ISO weeks). */
    week: date("week").notNull(),
    /** Drawn once at most. Null once the item is deleted. */
    itemId: integer("item_id").references(() => items.id, { onDelete: "set null" }),
    /** The source of the item when it was drawn: the one the miss counts for, even if the item moves to another. */
    sourceId: text("source_id")
      .notNull()
      .references(() => sources.id),
    drawnAt: timestamptz("drawn_at").notNull().defaultNow(),
    /** The member who rescued the item; null when nobody did, or once the account is deleted. */
    rescuedBy: text("rescued_by").references(() => user.id, { onDelete: "set null" }),
    /** When the item was rescued: what makes the row a miss. */
    rescuedAt: timestamptz("rescued_at"),
    /** The member who marked the sample of the week reviewed; null when nobody did, or once the account is deleted. */
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "set null" }),
    /**
     * When the sample was marked reviewed: the row then counts in the share of misses, for good. Also null in a
     * reviewed sample for an item that something else than a rescue had let in before: nobody could judge it.
     */
    reviewedAt: timestamptz("reviewed_at"),
  },
  (table) => [
    unique("filter_samples_item_id_unique").on(table.itemId),
    index("filter_samples_pack_id_week_idx").on(table.packId, table.week),
  ],
);

/**
 * The qualification sheet of a kept item, one per item. It outlives a return to the inbox, so keeping the
 * item again starts from it. The score out of 6 is the number of criteria met: it is computed, not stored.
 */
export const itemSheets = pgTable(
  "item_sheets",
  {
    itemId: integer("item_id")
      .primaryKey()
      .references(() => items.id, { onDelete: "cascade" }),
    /** Three lines at most. */
    summary: text("summary").notNull(),
    /** Language the summary is written in, which may differ from the item's. */
    summaryLang: text("summary_lang", { enum: SHEET_LANGS }).notNull(),
    // The reliability grid: each criterion is met or not.
    authorIdentity: boolean("author_identity").notNull(),
    intention: boolean("intention").notNull(),
    freshness: boolean("freshness").notNull(),
    evidence: boolean("evidence").notNull(),
    crossChecked: boolean("cross_checked").notNull(),
    relevance: boolean("relevance").notNull(),
    impact: text("impact", { enum: IMPACTS }).notNull(),
    /** One sentence on the impact. */
    impactNote: text("impact_note").notNull(),
    /** One of the pack's axis ids, checked against the pack when the sheet is written. */
    axis: text("axis").notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Cross-check links, http or https only. */
    links: text("links").array().notNull().default(sql`'{}'::text[]`),
    /** The member who wrote the sheet first; kept when the account is deleted, as an unknown author. */
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    /** The member who saved it last; null when unknown: saved before this was recorded, or by a deleted account. Never public. */
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    check("item_sheets_summary_lang_check", sql`${table.summaryLang} in ('fr', 'en')`),
    check("item_sheets_impact_check", sql`${table.impact} in ('low', 'medium', 'high')`),
  ],
);

// A check constraint cannot take a bound parameter: the limit is written into the SQL.
const noteLimit = sql.raw(String(REVIEW_NOTE_MAX_LENGTH));

/**
 * A member asking another to review the sheet of a retained item, and the answer. A row stays once answered,
 * so the sheet keeps its history. A request is open while `answered_at` is null; an item has at most one open
 * request, which the partial unique index guarantees even when two members ask at the same time. A withdrawn
 * request is deleted: it was never answered, so it has no history to keep.
 */
export const sheetReviews = pgTable(
  "sheet_reviews",
  {
    id: serial("id").primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    /** Null once the account is deleted; the request stays, by an unknown member. */
    requestedBy: text("requested_by").references(() => user.id, { onDelete: "set null" }),
    requestNote: text("request_note").notNull().default(""),
    requestedAt: timestamptz("requested_at").notNull().defaultNow(),
    answeredBy: text("answered_by").references(() => user.id, { onDelete: "set null" }),
    answerNote: text("answer_note").notNull().default(""),
    answeredAt: timestamptz("answered_at"),
  },
  (table) => [
    uniqueIndex("sheet_reviews_open_item_unique").on(table.itemId).where(sql`${table.answeredAt} is null`),
    index("sheet_reviews_item_id_idx").on(table.itemId),
    check("sheet_reviews_request_note_length_check", sql`char_length(${table.requestNote}) <= ${noteLimit}`),
    check("sheet_reviews_answer_note_length_check", sql`char_length(${table.answerNote}) <= ${noteLimit}`),
  ],
);

const digestBodyLimit = sql.raw(String(DIGEST_BODY_MAX_LENGTH));

/**
 * The digest of a pack for one week, in one language: a Markdown text written by the members from the items
 * kept that week. A draft stays private; once published it has a public page, and a later edit is a correction,
 * dated. There is at most one digest per pack, week and language.
 */
export const digests = pgTable(
  "digests",
  {
    id: serial("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id),
    /** The Monday the week starts on, in Paris time (ISO weeks). */
    week: date("week").notNull(),
    title: text("title").notNull(),
    /** Markdown, rendered without raw HTML. */
    body: text("body").notNull().default(""),
    lang: text("lang", { enum: DIGEST_LANGS }).notNull(),
    state: text("state", { enum: DIGEST_STATES }).notNull().default("draft"),
    /** The member who started the digest; kept when the account is deleted, as an unknown author. */
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    /** The member who saved it last; null when unknown: saved before this was recorded, or by a deleted account. Never public. */
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    publishedAt: timestamptz("published_at"),
    /** When a published digest was last edited; null while it is as first published. */
    correctedAt: timestamptz("corrected_at"),
  },
  (table) => [
    unique("digests_pack_id_week_lang_unique").on(table.packId, table.week, table.lang),
    check("digests_lang_check", sql`${table.lang} in ('fr', 'en')`),
    check("digests_state_check", sql`${table.state} in ('draft', 'published')`),
    check("digests_body_length_check", sql`char_length(${table.body}) <= ${digestBodyLimit}`),
    // ISO weeks start on Monday: day 1 of the ISO week.
    check("digests_week_monday_check", sql`extract(isodow from ${table.week}) = 1`),
    check(
      "digests_published_at_check",
      sql`(${table.state} = 'published') = (${table.publishedAt} is not null)`,
    ),
  ],
);

/** The items a digest cites, in the order the members chose. */
export const digestItems = pgTable(
  "digest_items",
  {
    digestId: integer("digest_id")
      .notNull()
      .references(() => digests.id, { onDelete: "cascade" }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
  },
  (table) => [primaryKey({ columns: [table.digestId, table.itemId] }), index("digest_items_item_id_idx").on(table.itemId)],
);

const articleBodyLimit = sql.raw(String(ARTICLE_BODY_MAX_LENGTH));
const articleSlugLimit = sql.raw(String(ARTICLE_SLUG_MAX_LENGTH));

/**
 * A long-form article of a pack, in one language: a Markdown text written by the members. Like a digest, a
 * draft stays private; once published it has a public page, and a later edit is a correction, dated. Its slug,
 * made from the title, names it in the public address and is unique within the pack.
 */
export const articles = pgTable(
  "articles",
  {
    id: serial("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id),
    /** Lower-case words joined by hyphens, like the pack ids. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    /** Markdown, rendered without raw HTML. */
    body: text("body").notNull().default(""),
    lang: text("lang", { enum: ARTICLE_LANGS }).notNull(),
    state: text("state", { enum: ARTICLE_STATES }).notNull().default("draft"),
    /** The member who started the article; kept when the account is deleted, as an unknown author. Never public. */
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    /** The member who saved it last; null when unknown: saved before this was recorded, or by a deleted account. Never public. */
    updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
    publishedAt: timestamptz("published_at"),
    /** When a published article was last edited; null while it is as first published. */
    correctedAt: timestamptz("corrected_at"),
  },
  (table) => [
    unique("articles_pack_id_slug_unique").on(table.packId, table.slug),
    index("articles_pack_id_state_idx").on(table.packId, table.state),
    check("articles_lang_check", sql`${table.lang} in ('fr', 'en')`),
    check("articles_state_check", sql`${table.state} in ('draft', 'published')`),
    check("articles_body_length_check", sql`char_length(${table.body}) <= ${articleBodyLimit}`),
    check(
      "articles_slug_check",
      sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${table.slug}) <= ${articleSlugLimit}`,
    ),
    check(
      "articles_published_at_check",
      sql`(${table.state} = 'published') = (${table.publishedAt} is not null)`,
    ),
  ],
);

/** The retained items an article cites, in the order the members chose. */
export const articleItems = pgTable(
  "article_items",
  {
    articleId: integer("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.articleId, table.itemId] }),
    index("article_items_item_id_idx").on(table.itemId),
  ],
);

export const sourceStats = pgTable(
  "source_stats",
  {
    sourceId: text("source_id")
      .notNull()
      .references(() => sources.id),
    day: date("day").notNull(),
    newCount: integer("new_count").notNull().default(0),
    filteredCount: integer("filtered_count").notNull().default(0),
    duplicateCount: integer("duplicate_count").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.sourceId, table.day] })],
);

export const collectRuns = pgTable("collect_runs", {
  id: serial("id").primaryKey(),
  startedAt: timestamptz("started_at").notNull().defaultNow(),
  finishedAt: timestamptz("finished_at"),
  sourcesOk: integer("sources_ok").notNull().default(0),
  sourcesFailed: integer("sources_failed").notNull().default(0),
  itemsNew: integer("items_new").notNull().default(0),
  itemsFiltered: integer("items_filtered").notNull().default(0),
});

export type Pack = typeof packs.$inferSelect;
export type NewPack = typeof packs.$inferInsert;
export type Source = typeof sources.$inferSelect;
export type NewSource = typeof sources.$inferInsert;
export type Item = typeof items.$inferSelect;
export type NewItem = typeof items.$inferInsert;
export type ItemRead = typeof itemReads.$inferSelect;
export type ReadBatch = typeof readBatches.$inferSelect;
export type ItemSheet = typeof itemSheets.$inferSelect;
export type NewItemSheet = typeof itemSheets.$inferInsert;
export type SheetReview = typeof sheetReviews.$inferSelect;
export type Digest = typeof digests.$inferSelect;
export type DigestItem = typeof digestItems.$inferSelect;
export type Article = typeof articles.$inferSelect;
export type ArticleItem = typeof articleItems.$inferSelect;
export type SourceStat = typeof sourceStats.$inferSelect;
export type NewSourceStat = typeof sourceStats.$inferInsert;
export type CollectRun = typeof collectRuns.$inferSelect;
export type NewCollectRun = typeof collectRuns.$inferInsert;
