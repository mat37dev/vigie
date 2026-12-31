import type { Metadata } from "next";
import { LOCALES, type Locale } from "@/i18n/config";
import { publicItemPath } from "./params";

const FALLBACK_ORIGIN = "http://localhost:3000";

/** The Open Graph name of each locale. */
const OG_LOCALES: Record<string, string> = { fr: "fr_FR", en: "en_US" };

/**
 * The origin the site is served from, for the absolute addresses of shared links: `SITE_URL` when set, else
 * `BETTER_AUTH_URL`, which must already equal it, else the local development server.
 */
export function siteOrigin(env: Record<string, string | undefined> = process.env): string {
  for (const value of [env.SITE_URL, env.BETTER_AUTH_URL]) {
    if (!value) {
      continue;
    }
    try {
      const url = new URL(value);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // Not an address: try the next one.
    }
  }
  return FALLBACK_ORIGIN;
}

/** Spaces instead of line breaks and runs of spaces, for a description shown on one line. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The absolute address of a page in each locale, by its path in a locale: what its `hreflang` links announce. */
export function localeAddresses(pathFor: (locale: string) => string, origin: string): Record<Locale, string> {
  return Object.fromEntries(LOCALES.map((locale) => [locale, `${origin}${pathFor(locale)}`])) as Record<Locale, string>;
}

type PublicMetadataInput = {
  locale: string;
  /** The path of the page in a locale, with its query string if any. */
  pathFor: (locale: string) => string;
  title: string;
  description: string;
  type: "website" | "article";
  /** An RSS feed to announce with `<link rel="alternate">`, by its path and title. */
  feed?: { path: string; title: string };
  /** False for a page search engines should leave out. */
  index?: boolean;
  origin?: string;
};

/**
 * The metadata of a public page, so a shared link shows a preview: title, description, the canonical address
 * and the same page in each locale, Open Graph and a summary card.
 */
export function publicMetadata({
  locale,
  pathFor,
  title,
  description,
  type,
  feed,
  index = true,
  origin = siteOrigin(),
}: PublicMetadataInput): Metadata {
  const url = (target: string) => `${origin}${pathFor(target)}`;
  const text = oneLine(description);

  return {
    title,
    description: text,
    ...(index ? {} : { robots: { index: false } }),
    alternates: {
      canonical: url(locale),
      languages: localeAddresses(pathFor, origin),
      ...(feed ? { types: { "application/rss+xml": [{ url: `${origin}${feed.path}`, title: feed.title }] } } : {}),
    },
    openGraph: {
      title,
      description: text,
      type,
      locale: OG_LOCALES[locale] ?? locale,
      alternateLocale: LOCALES.filter((candidate) => candidate !== locale).map((candidate) => OG_LOCALES[candidate]),
      url: url(locale),
      siteName: "Vigie",
    },
    twitter: { card: "summary", title, description: text },
  };
}

/** The metadata of the public page of an item: its title, and its summary as the description. */
export function publicItemMetadata(
  locale: string,
  item: { id: number; title: string; summary: string },
  origin: string = siteOrigin(),
): Metadata {
  return publicMetadata({
    locale,
    pathFor: (target) => publicItemPath(target, item.id),
    title: `${item.title} · Vigie`,
    description: item.summary,
    type: "article",
    origin,
  });
}
