import { parseFeed } from "feedsmith";
import type { AnyFeed } from "feedsmith";
import { itemFormat } from "@/collect/format";
import { cleanExcerpt } from "@/collect/normalize";
import { sourceAddress } from "@/packs/schema";
import { type Connector, ConnectorError, download, MAX_ENTRIES, type RawEntry, USER_AGENT } from "./http";

const ACCEPT = "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5";
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;
const TITLE_MAX = 300;

/** A media file attached to an entry, by MIME type or Media RSS `medium`. */
type Media = { type?: string; medium?: string };

type Candidate = { link?: string; title?: string; excerpt?: string; date?: string; media: Media[] };

type AtomLike = { href?: string; rel?: string };

function atomLink(links: AtomLike[] | undefined): string | undefined {
  const usable = (links ?? []).filter((link) => typeof link.href === "string" && link.href.trim() !== "");
  const alternate = usable.find((link) => link.rel === undefined || link.rel === "alternate");
  return (alternate ?? usable[0])?.href;
}

type MediaLike = {
  description?: { value?: string };
  contents?: Media[];
  groups?: { description?: { value?: string }; contents?: Media[] }[];
};

/** The Media RSS contents of an entry, its groups included. */
function mediaContents(media: MediaLike | undefined): Media[] {
  return [...(media?.contents ?? []), ...(media?.groups ?? []).flatMap((group) => group.contents ?? [])];
}

function mediaDescription(media: MediaLike | undefined): string | undefined {
  return media?.description?.value ?? media?.groups?.find((group) => group.description?.value)?.description?.value;
}

function firstNonEmpty(...values: (string | undefined)[]): string | undefined {
  return values.find((value) => typeof value === "string" && value.trim() !== "");
}

function candidates(parsed: AnyFeed<string>): Candidate[] {
  switch (parsed.format) {
    case "rss":
      return (parsed.feed.items ?? []).map((item) => ({
        link: item.link,
        title: item.title,
        excerpt: firstNonEmpty(item.description, item.content?.encoded, mediaDescription(item.media)),
        date: item.pubDate ?? item.dc?.dates?.[0],
        media: [...(item.enclosures ?? []), ...mediaContents(item.media)],
      }));
    case "atom":
      return (parsed.feed.entries ?? []).map((entry) => ({
        link: atomLink(entry.links),
        title: entry.title?.value,
        excerpt: firstNonEmpty(entry.summary?.value, entry.content?.value, mediaDescription(entry.media)),
        date: entry.published ?? entry.updated,
        media: [...(entry.links ?? []).filter((link) => link.rel === "enclosure"), ...mediaContents(entry.media)],
      }));
    case "rdf":
      return (parsed.feed.items ?? []).map((item) => ({
        link: item.link,
        title: item.title,
        excerpt: firstNonEmpty(item.description, item.content?.encoded, mediaDescription(item.media)),
        date: item.dc?.dates?.[0],
        media: mediaContents(item.media),
      }));
    case "json":
      return (parsed.feed.items ?? []).map((item) => ({
        link: item.url ?? item.external_url,
        title: item.title,
        excerpt: firstNonEmpty(item.summary, item.content_text, item.content_html),
        date: item.date_published ?? item.date_modified,
        media: (item.attachments ?? []).map((attachment) => ({ type: attachment.mime_type })),
      }));
  }
}

/** A readable date that is not absurdly far in the future, else null. */
function readDate(raw: string | undefined, now: Date): Date | null {
  if (!raw) return null;
  const date = new Date(raw);
  const time = date.getTime();
  if (Number.isNaN(time) || time > now.getTime() + FUTURE_TOLERANCE_MS) return null;
  return date;
}

type Dated = { candidate: Candidate; url: string; publishedAt: Date | null };

function newestFirst(a: Dated, b: Dated): number {
  if (a.publishedAt === null) return b.publishedAt === null ? 0 : 1;
  if (b.publishedAt === null) return -1;
  return b.publishedAt.getTime() - a.publishedAt.getTime();
}

/**
 * A link given relative to the feed (`/posts/a`, `posts/a`, `//host/a`, `?id=3`) read against the feed's own
 * address. An absolute link is returned as it is, and so is one that cannot be read at all: the collector
 * counts it as dropped.
 */
function resolveLink(link: string, base: string): string {
  if (URL.canParse(link)) return link;
  try {
    return new URL(link, base).href;
  } catch {
    return link;
  }
}

export const rssConnector: Connector = async (source, deps) => {
  const address = sourceAddress(source);
  const { body, validators } = await download(source.id, address, deps, {
    headers: { "User-Agent": USER_AGENT, Accept: ACCEPT },
    validators: deps.validators,
  });

  let parsed: AnyFeed<string>;
  try {
    parsed = parseFeed<string>(body);
  } catch {
    throw new ConnectorError(source.id, "not a feed");
  }

  const now = deps.now();
  let dropped = 0;
  // Cheap checks and the sort come first, so the text cleaning only runs for the entries that are kept.
  const dated = candidates(parsed)
    .flatMap((candidate): Dated[] => {
      const link = candidate.link?.trim();
      if (!link || !candidate.title?.trim()) {
        dropped += 1;
        return [];
      }
      return [{ candidate, url: resolveLink(link, address), publishedAt: readDate(candidate.date, now) }];
    })
    .sort(newestFirst);

  const entries: RawEntry[] = [];
  for (const { candidate, url, publishedAt } of dated) {
    if (entries.length >= MAX_ENTRIES) break;
    // A title that is only markup cleans to nothing: skip it and take the next candidate.
    const title = cleanExcerpt(candidate.title ?? "", TITLE_MAX);
    if (!title) {
      dropped += 1;
      continue;
    }
    entries.push({
      url,
      title,
      excerpt: cleanExcerpt(candidate.excerpt ?? ""),
      publishedAt,
      format: itemFormat(url, candidate.media),
    });
  }
  return { entries, dropped, validators };
};
