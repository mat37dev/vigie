import type { ItemFormat } from "@/collect/format";
import type { SourceConfig } from "@/packs/schema";

/** One entry read from a source. `format` is what the connector knows of it; the link decides when absent. */
export type RawEntry = { url: string; title: string; excerpt: string; publishedAt: Date | null; format?: ItemFormat };
export type ConnectorDeps = {
  fetch: typeof fetch;
  now: () => Date;
  /** Settings read by some connectors (`SEC_CONTACT`); `process.env` when absent. */
  env?: Readonly<Record<string, string | undefined>>;
};
/**
 * What a connector read: the entries it kept (50 at most, newest first) and how many it had to leave out
 * because they cannot be used, such as a feed item without a link or a title. Entries that are only past the
 * limit of `MAX_ENTRIES` are not counted.
 */
export type ConnectorResult = { entries: RawEntry[]; dropped: number };
export type Connector = (source: SourceConfig, deps: ConnectorDeps) => Promise<ConnectorResult>;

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

export type DownloadOptions = {
  headers: Record<string, string>;
  /** Largest body accepted, in bytes; `MAX_BODY_BYTES` by default. */
  maxBytes?: number;
  /** A hint added to the message of an HTTP error status, such as what a 404 means for this kind of source. */
  statusHint?: (status: number) => string | undefined;
};

class BodyTooLargeError extends Error {}

/** Short, single-line description of a failed request, taken from the root cause. */
function describeFailure(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const message = cause instanceof Error ? cause.message : String(cause);
  return message.replace(/\s+/g, " ").trim().slice(0, 200) || "unknown error";
}

/** Prefer the HTTP charset. The XML declaration is ASCII, so we can read it before decoding the feed. */
function decodeBody(body: Buffer, contentType: string | null): string {
  const parameter = /(?:^|;)\s*charset\s*=\s*([^;]*)/i.exec(contentType ?? "")?.[1];
  const charset =
    parameter?.trim().replace(/^(["'])(.*)\1$/, "$2") ??
    /^\s*<\?xml\s[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(body.subarray(0, 1024).toString("latin1"))?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

async function readBody(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return decodeBody(Buffer.concat(chunks), response.headers.get("content-type"));
}

async function fetchAndRead(
  sourceId: string,
  url: string,
  deps: ConnectorDeps,
  options: DownloadOptions,
  signal: AbortSignal,
): Promise<string> {
  const maxBytes = options.maxBytes ?? MAX_BODY_BYTES;
  try {
    const response = await deps.fetch(url, { headers: options.headers, redirect: "follow", signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const hint = options.statusHint?.(response.status);
      throw new ConnectorError(sourceId, hint ? `HTTP ${response.status} (${hint})` : `HTTP ${response.status}`);
    }
    return await readBody(response, maxBytes);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    if (error instanceof BodyTooLargeError) {
      throw new ConnectorError(sourceId, `body larger than ${Math.round(maxBytes / (1024 * 1024))} MB`);
    }
    throw new ConnectorError(sourceId, `network error: ${describeFailure(error)}`);
  }
}

/**
 * Fetch `url` and read its body as text, within the time and size limits, rejecting after the timeout even
 * when `fetch` ignores its abort signal. Every failure is a `ConnectorError` that never quotes the body.
 */
export async function download(
  sourceId: string,
  url: string,
  deps: ConnectorDeps,
  options: DownloadOptions,
): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ConnectorError(sourceId, `timeout after ${FETCH_TIMEOUT_MS} ms`));
    }, FETCH_TIMEOUT_MS);
  });

  const work = fetchAndRead(sourceId, url, deps, options, controller.signal);
  // After a timeout the read may still fail on its own; that failure is no longer of interest.
  work.catch(() => undefined);

  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
