import { z } from "zod";
import { cleanExcerpt } from "@/collect/normalize";
import { sourceAddress } from "@/packs/schema";
import { type Connector, ConnectorError, download, MAX_ENTRIES, type RawEntry, USER_AGENT } from "./http";

const TITLE_MAX = 300;

/** The part of a search answer that is read; every field of a story is checked where it is used. */
const answerSchema = z.object({ hits: z.array(z.record(z.string(), z.unknown())) });

/** The discussion of a story on Hacker News. */
export function hnItemUrl(id: string): string {
  return `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** An http(s) address, else null: a story without a link (Ask HN) points to its discussion instead. */
function httpUrl(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const { protocol } = new URL(value);
  return protocol === "http:" || protocol === "https:" ? value : null;
}

/** The date of a story: its Unix time, else its ISO date, else none. */
function storyDate(hit: Record<string, unknown>): Date | null {
  const seconds = hit.created_at_i;
  if (typeof seconds === "number" && Number.isFinite(seconds)) return new Date(seconds * 1000);
  const iso = text(hit.created_at);
  const date = new Date(iso);
  return iso !== "" && !Number.isNaN(date.getTime()) ? date : null;
}

/**
 * Reads the newest Hacker News stories matching the query of an `hn-search` source. Each story gives its own
 * link (so that the same article brought by a feed is a duplicate, not a second item), or its discussion when
 * it has none; the text of an Ask or Show HN story is the excerpt.
 */
export const hnSearchConnector: Connector = async (source, deps) => {
  if (source.type !== "hn-search") throw new ConnectorError(source.id, `not an hn-search source: ${source.type}`);
  const { body, validators } = await download(source.id, sourceAddress(source), deps, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    validators: deps.validators,
  });

  let hits: Record<string, unknown>[];
  try {
    hits = answerSchema.parse(JSON.parse(body)).hits;
  } catch {
    throw new ConnectorError(source.id, "not a search answer");
  }

  let dropped = 0;
  const entries: RawEntry[] = [];
  for (const hit of hits) {
    const id = text(hit.objectID);
    const title = cleanExcerpt(text(hit.title), TITLE_MAX);
    if (id === "" || title === "") {
      dropped += 1;
      continue;
    }
    entries.push({
      url: httpUrl(hit.url) ?? hnItemUrl(id),
      title,
      excerpt: cleanExcerpt(text(hit.story_text)),
      publishedAt: storyDate(hit),
    });
  }
  entries.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return { entries: entries.slice(0, MAX_ENTRIES), dropped, validators };
};
