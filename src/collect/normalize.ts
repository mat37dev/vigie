import { createHash } from "node:crypto";

const TRACKING_PARAMS = new Set(["fbclid", "gclid", "mc_cid", "mc_eid", "igshid"]);

function isTrackingParam(name: string): boolean {
  const key = name.toLowerCase();
  return key.startsWith("utm_") || TRACKING_PARAMS.has(key);
}

function parseHttp(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url : null;
}

function canonicalize(raw: string, unwrapGoogle: boolean): string | null {
  const url = parseHttp(raw);
  if (!url) return null;

  if (unwrapGoogle && (url.hostname === "www.google.com" || url.hostname === "google.com") && url.pathname === "/url") {
    const target = url.searchParams.get("url") ?? url.searchParams.get("q");
    if (target !== null) return canonicalize(target, false);
  }

  url.hash = "";

  // Filter the raw query pairs so the remaining parameters keep their original order and encoding.
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((pair) => {
      if (pair === "") return false;
      const eq = pair.indexOf("=");
      const rawName = eq === -1 ? pair : pair.slice(0, eq);
      let name = rawName;
      try {
        name = decodeURIComponent(rawName.replace(/\+/g, " "));
      } catch {
        // keep the raw name when it is not valid percent-encoding
      }
      return !isTrackingParam(name);
    });
  url.search = kept.join("&");

  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path === "" ? "/" : path;

  return url.href;
}

/** Canonical form of an http(s) URL, or null for anything else. */
export function canonicalUrl(raw: string): string | null {
  return canonicalize(raw, true);
}

/** SHA-256 of a canonical URL, as lowercase hexadecimal. */
export function urlHash(canonical: string): string {
  return createHash("sha256").update(canonical).digest("hex");
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
};

const BLOCK_TAGS =
  /^<\/?(?:p|br|div|li|ul|ol|tr|td|th|table|blockquote|section|article|hr|h[1-6])(?:[\s/>])/i;

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : "\ufffd";
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Turn a feed excerpt (possibly HTML) into short plain text of at most `max` characters. */
export function cleanExcerpt(html: string, max = 500): string {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi, " ")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<\/?[a-z!?][^>]*>/gi, (tag) => (BLOCK_TAGS.test(tag) ? " " : ""));

  const text = decodeEntities(stripped).replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  if (max < 1) return "";

  let cut = text.slice(0, max - 1);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}
