import { parseFeed } from "feedsmith";
import type { AnyFeed } from "feedsmith";
import { cleanExcerpt } from "@/collect/normalize";
import type { SourceConfig } from "@/packs/schema";

export type RawEntry = { url: string; title: string; excerpt: string; publishedAt: Date | null };
export type ConnectorDeps = { fetch: typeof fetch; now: () => Date };
export type Connector = (source: SourceConfig, deps: ConnectorDeps) => Promise<RawEntry[]>;

export class ConnectorError extends Error {
  readonly sourceId: string;

  constructor(sourceId: string, message: string) {
    super(message);
    this.name = "ConnectorError";
    this.sourceId = sourceId;
  }
}

export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
export const MAX_ENTRIES = 50;

/** How Vigie names itself to the sites it reads. */
export const USER_AGENT = "Vigie/0.1 (+https://github.com/mat37dev/vigie)";
const ACCEPT = "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5";
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;
const TITLE_MAX = 300;

class BodyTooLargeError extends Error {}

/** Short, single-line description of a failed request, taken from the root cause. */
function describeFailure(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const message = cause instanceof Error ? cause.message : String(cause);
  return message.replace(/\s+/g, " ").trim().slice(0, 200) || "unknown error";
}

async function readBody(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

async function fetchAndRead(source: SourceConfig, deps: ConnectorDeps, signal: AbortSignal): Promise<string> {
  try {
    const response = await deps.fetch(source.url, {
      headers: { "User-Agent": USER_AGENT, Accept: ACCEPT },
      redirect: "follow",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ConnectorError(source.id, `HTTP ${response.status}`);
    }
    return await readBody(response);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    if (error instanceof BodyTooLargeError) throw new ConnectorError(source.id, "body larger than 5 MB");
    throw new ConnectorError(source.id, `network error: ${describeFailure(error)}`);
  }
}

/** Fetch and read the body, rejecting after the timeout even when `fetch` ignores its abort signal. */
async function download(source: SourceConfig, deps: ConnectorDeps): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ConnectorError(source.id, `timeout after ${FETCH_TIMEOUT_MS} ms`));
    }, FETCH_TIMEOUT_MS);
  });

  const work = fetchAndRead(source, deps, controller.signal);
  // After a timeout the read may still fail on its own; that failure is no longer of interest.
  work.catch(() => undefined);

  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type Candidate = { link?: string; title?: string; excerpt?: string; date?: string };

type AtomLike = { href?: string; rel?: string };

function atomLink(links: AtomLike[] | undefined): string | undefined {
  const usable = (links ?? []).filter((link) => typeof link.href === "string" && link.href.trim() !== "");
  const alternate = usable.find((link) => link.rel === undefined || link.rel === "alternate");
  return (alternate ?? usable[0])?.href;
}

type MediaLike = {
  description?: { value?: string };
  groups?: { description?: { value?: string } }[];
};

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
      }));
    case "atom":
      return (parsed.feed.entries ?? []).map((entry) => ({
        link: atomLink(entry.links),
        title: entry.title?.value,
        excerpt: firstNonEmpty(entry.summary?.value, entry.content?.value, mediaDescription(entry.media)),
        date: entry.published ?? entry.updated,
      }));
    case "rdf":
      return (parsed.feed.items ?? []).map((item) => ({
        link: item.link,
        title: item.title,
        excerpt: firstNonEmpty(item.description, item.content?.encoded, mediaDescription(item.media)),
        date: item.dc?.dates?.[0],
      }));
    case "json":
      return (parsed.feed.items ?? []).map((item) => ({
        link: item.url ?? item.external_url,
        title: item.title,
        excerpt: firstNonEmpty(item.summary, item.content_text, item.content_html),
        date: item.date_published ?? item.date_modified,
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

export const rssConnector: Connector = async (source, deps) => {
  const body = await download(source, deps);

  let parsed: AnyFeed<string>;
  try {
    parsed = parseFeed<string>(body);
  } catch {
    throw new ConnectorError(source.id, "not a feed");
  }

  const now = deps.now();
  // Cheap checks and the sort come first, so the text cleaning only runs for the entries that are kept.
  const dated = candidates(parsed)
    .flatMap((candidate): Dated[] => {
      const url = candidate.link?.trim();
      if (!url || !candidate.title?.trim()) return [];
      return [{ candidate, url, publishedAt: readDate(candidate.date, now) }];
    })
    .sort(newestFirst);

  const entries: RawEntry[] = [];
  for (const { candidate, url, publishedAt } of dated) {
    if (entries.length >= MAX_ENTRIES) break;
    // A title that is only markup cleans to nothing: skip it and take the next candidate.
    const title = cleanExcerpt(candidate.title ?? "", TITLE_MAX);
    if (!title) continue;
    entries.push({ url, title, excerpt: cleanExcerpt(candidate.excerpt ?? ""), publishedAt });
  }
  return entries;
};
