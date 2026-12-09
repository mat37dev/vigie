import { request as httpRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";
import { USER_AGENT } from "@/collect/connectors";
import { cleanExcerpt } from "@/collect/normalize";
import { checkTarget, guardedLookup } from "./address-guard";
import { TITLE_MAX_LENGTH } from "./fields";

export const TITLE_FETCH_TIMEOUT_MS = 10_000;
export const TITLE_MAX_BODY_BYTES = 1024 * 1024;
export const TITLE_MAX_REDIRECTS = 3;

const ACCEPT = "text/html, application/xhtml+xml;q=0.9";
const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

type Attributes = Map<string, string>;

/** The attributes of one tag, names in lower case; values are left encoded. */
function attributes(tag: string): Attributes {
  const found: Attributes = new Map();
  const pattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/g;
  for (const match of tag.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (!found.has(name)) found.set(name, match[2] ?? match[3] ?? match[4] ?? "");
  }
  return found;
}

/**
 * The title of an HTML page: its `og:title` when it has one, else its `<title>`, cleaned like the titles of
 * the feeds and cut to the title limit. Null when the page has neither, or only an empty one.
 */
export function extractTitle(html: string): string | null {
  for (const [tag] of html.matchAll(/<meta\b[^<>]*>/gi)) {
    const attrs = attributes(tag);
    const key = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    if (key === "og:title") {
      const title = cleanExcerpt(attrs.get("content") ?? "", TITLE_MAX_LENGTH);
      if (title) return title;
    }
  }
  const match = /<title\b[^<>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title = match ? cleanExcerpt(match[1], TITLE_MAX_LENGTH) : "";
  return title || null;
}

/** The media type and charset of a Content-Type header, in lower case. */
function contentType(header: string | undefined): { type: string; charset: string | null } {
  const [type = "", ...params] = (header ?? "").split(";");
  const charset = params
    .map((param) => param.trim().toLowerCase())
    .find((param) => param.startsWith("charset="))
    ?.slice("charset=".length)
    .replace(/^"|"$/g, "");
  return { type: type.trim().toLowerCase(), charset: charset || null };
}

/** Decodes the body with the charset of the header, else of a `<meta charset>`, else UTF-8. */
function decode(body: Buffer, headerCharset: string | null): string {
  const declared =
    headerCharset ??
    /<meta\b[^<>]*charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(declared).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** The body as sent: a compressed one is inflated, so the size limit applies to what is read. */
function bodyStream(response: IncomingMessage): Readable {
  switch ((response.headers["content-encoding"] ?? "").trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return response.pipe(createGunzip());
    case "deflate":
      return response.pipe(createInflate());
    case "br":
      return response.pipe(createBrotliDecompress());
    default:
      return response;
  }
}

/** Reads at most `max` bytes, then stops: the title is at the top of the page. */
async function readStart(stream: Readable, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = chunk as Buffer;
    chunks.push(buffer.subarray(0, max - size));
    size += Math.min(buffer.length, max - size);
    if (size >= max) break;
  }
  stream.destroy();
  return Buffer.concat(chunks);
}

export type TitleFetchDeps = {
  /** Wraps the resolver; the tests use it to reach a local server. */
  lookup?: RequestOptions["lookup"];
  /** Checks each address before it is requested; the tests use it to reach a local server. */
  check?: (target: URL) => void;
  timeoutMs?: number;
};

function get(target: URL, deps: Required<TitleFetchDeps>, signal: AbortSignal): Promise<IncomingMessage> {
  const request = target.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(
      target,
      {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: ACCEPT, "Accept-Encoding": "gzip, deflate, br" },
        lookup: deps.lookup,
        signal,
      },
      resolve,
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

async function fetchTitle(start: URL, deps: Required<TitleFetchDeps>, signal: AbortSignal): Promise<string | null> {
  let target = start;
  for (let redirects = 0; ; redirects += 1) {
    deps.check(target);
    const response = await get(target, deps, signal);
    const status = response.statusCode ?? 0;
    if (REDIRECTS.has(status) && response.headers.location) {
      response.resume();
      if (redirects >= TITLE_MAX_REDIRECTS) return null;
      target = new URL(response.headers.location, target);
      continue;
    }
    const { type, charset } = contentType(response.headers["content-type"]);
    if (status < 200 || status > 299 || !HTML_TYPES.has(type)) {
      response.resume();
      return null;
    }
    return extractTitle(decode(await readStart(bodyStream(response), TITLE_MAX_BODY_BYTES), charset));
  }
}

/**
 * Reads the title of a page for the form that adds an item by hand, and nothing else of the page. One GET
 * with the Vigie User-Agent, at most three redirects, a 10-second limit for the whole chain, at most 1 MiB of
 * body, HTML only. Every address of the chain must be public (see `address-guard.ts`). Null on any failure:
 * the member then types the title.
 */
export async function fetchPageTitle(url: string, deps: TitleFetchDeps = {}): Promise<string | null> {
  const full: Required<TitleFetchDeps> = {
    lookup: deps.lookup ?? guardedLookup(),
    check: deps.check ?? checkTarget,
    timeoutMs: deps.timeoutMs ?? TITLE_FETCH_TIMEOUT_MS,
  };
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return null;
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, full.timeoutMs);
  });
  const work = fetchTitle(start, full, controller.signal).catch(() => null);
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

