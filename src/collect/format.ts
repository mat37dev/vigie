/**
 * What kind of content an item is, so a member can tell a video from a blog post before opening it.
 * `article` is the default: anything that is not recognised as one of the others.
 */
export const ITEM_FORMATS = ["article", "video", "podcast", "release", "filing", "market"] as const;
export type ItemFormat = (typeof ITEM_FORMATS)[number];

export function isItemFormat(value: unknown): value is ItemFormat {
  return typeof value === "string" && (ITEM_FORMATS as readonly string[]).includes(value);
}

/** Hosts whose pages are videos, compared without a leading `www.` or `m.`. */
const VIDEO_HOSTS = new Set(["youtube.com", "youtu.be", "vimeo.com", "dailymotion.com", "dai.ly", "twitch.tv"]);

/** Hosts whose pages are podcast episodes or shows. */
const PODCAST_HOSTS = new Set([
  "podcasts.apple.com",
  "anchor.fm",
  "podcasters.spotify.com",
  "creators.spotify.com",
  "ausha.co",
  "podcast.ausha.co",
  "smartlink.ausha.co",
  "overcast.fm",
  "pca.st",
  "pocketcasts.com",
  "castbox.fm",
  "podbean.com",
  "buzzsprout.com",
  "simplecast.com",
  "transistor.fm",
]);

function host(url: URL): string {
  return url.hostname.toLowerCase().replace(/^(www|m)\./, "");
}

/** The format the link alone tells, or null when it says nothing (most article links). */
export function formatFromUrl(raw: string): ItemFormat | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const name = host(url);
  const path = url.pathname.toLowerCase();

  if (VIDEO_HOSTS.has(name) || (name === "ted.com" && path.startsWith("/talks/"))) {
    return "video";
  }
  if (
    PODCAST_HOSTS.has(name) ||
    name.endsWith(".podbean.com") ||
    name.endsWith(".buzzsprout.com") ||
    name.endsWith(".simplecast.com") ||
    name.endsWith(".transistor.fm") ||
    (name === "open.spotify.com" && /^\/(episode|show)\//.test(path)) ||
    (name === "deezer.com" && /\/(episode|show)\//.test(path)) ||
    (name === "soundcloud.com" && path.split("/").filter(Boolean).length >= 2)
  ) {
    return "podcast";
  }
  if (
    (name === "github.com" && /^\/[^/]+\/[^/]+\/releases(\/|$)/.test(path)) ||
    (name === "gitlab.com" && /\/-\/releases(\/|$)/.test(path)) ||
    /\/(release-notes|releasenotes|changelog|changelogs)(\/|$|\.)/.test(path)
  ) {
    return "release";
  }
  return null;
}

/**
 * The format given by the media files a feed entry carries (RSS enclosures, Atom enclosure links, Media RSS
 * contents, JSON Feed attachments), from their MIME type or Media RSS `medium`. Images say nothing: many
 * article feeds attach their cover picture.
 */
export function formatFromMedia(media: ReadonlyArray<{ type?: string; medium?: string }>): ItemFormat | null {
  let audio = false;
  for (const { type, medium } of media) {
    const kind = (medium ?? type?.split("/")[0] ?? "").trim().toLowerCase();
    if (kind === "video") return "video";
    if (kind === "audio") audio = true;
  }
  return audio ? "podcast" : null;
}

/**
 * The format of a collected or added link: a video or podcast host first (a YouTube link is a video whatever
 * the feed attaches), then the attached media, then a release page, else an article.
 */
export function itemFormat(url: string, media: ReadonlyArray<{ type?: string; medium?: string }> = []): ItemFormat {
  const fromUrl = formatFromUrl(url);
  if (fromUrl === "video" || fromUrl === "podcast") return fromUrl;
  return formatFromMedia(media) ?? fromUrl ?? "article";
}
