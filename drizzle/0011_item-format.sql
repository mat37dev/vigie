ALTER TABLE "items" ADD COLUMN "format" text DEFAULT 'article' NOT NULL;--> statement-breakpoint
-- The stored items get their format once, from what is still known of them: the type of their source and their
-- link, by the same rules as the collector (src/collect/format.ts). The feed enclosures are not stored, so an
-- episode whose link is a plain web page is taken as a podcast when its source is in the video-podcast category.
UPDATE "items" SET "format" = CASE
  WHEN s."type" = 'sec-filings' THEN 'filing'
  WHEN s."type" = 'stock-move' THEN 'market'
  WHEN "items"."url" ~ '^https?://(www\.|m\.)?(youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|dai\.ly|twitch\.tv)([/?#:]|$)'
    OR "items"."url" ~ '^https?://(www\.)?ted\.com/talks/' THEN 'video'
  WHEN "items"."url" ~ '^https?://(www\.)?(podcasts\.apple\.com|anchor\.fm|podcasters\.spotify\.com|creators\.spotify\.com|([a-z0-9-]+\.)?ausha\.co|overcast\.fm|pca\.st|pocketcasts\.com|castbox\.fm|([a-z0-9-]+\.)?podbean\.com|([a-z0-9-]+\.)?buzzsprout\.com|([a-z0-9-]+\.)?simplecast\.com|([a-z0-9-]+\.)?transistor\.fm)([/?#:]|$)'
    OR "items"."url" ~ '^https?://open\.spotify\.com/(episode|show)/' THEN 'podcast'
  WHEN s."category" = 'video-podcast' THEN 'podcast'
  WHEN "items"."url" ~ '^https?://(www\.)?github\.com/[^/]+/[^/]+/releases([/?#]|$)'
    OR "items"."url" ~ '^https?://(www\.)?gitlab\.com/.*/-/releases([/?#]|$)'
    OR lower("items"."url") ~ '^https?://[^/]+/(.*/)?(release-notes|releasenotes|changelog|changelogs)([/?#.]|$)' THEN 'release'
  ELSE 'article'
END
FROM "sources" AS s
WHERE s."id" = "items"."source_id";--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_format_check" CHECK ("items"."format" in ('article', 'video', 'podcast', 'release', 'filing', 'market'));
