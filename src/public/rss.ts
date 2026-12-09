/*
 * An RSS 2.0 document, written by hand: a feed is a short, fixed shape, and writing it here keeps every value
 * escaped the same way. The values come from members and from collected feeds, so each one is cleaned of the
 * characters XML 1.0 forbids and escaped before it is written.
 */

/** Characters XML 1.0 allows: tab, line breaks and everything from the space up, but surrogates and U+FFFE/F. */
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/** Text safe inside an XML element or a quoted attribute: forbidden characters dropped, markup characters escaped. */
export function xmlText(value: string): string {
  return value
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** A date as RSS 2.0 wants it (RFC 822), in UTC: `Wed, 09 Dec 2026 09:00:00 GMT`. */
export function rssDate(date: Date): string {
  return date.toUTCString();
}

export type RssItem = {
  title: string;
  /** Absolute address of the public page; also the item's permanent id. */
  link: string;
  date: Date;
  /** Plain text. */
  description: string;
  categories: string[];
};

export type RssChannel = {
  title: string;
  /** Absolute address of the pack's public page. */
  link: string;
  description: string;
  /** `fr` or `en`. */
  language: string;
  /** Absolute address of the feed itself, for `atom:link rel="self"`. */
  self: string;
  items: RssItem[];
};

const element = (name: string, value: string, indent: string) => `${indent}<${name}>${xmlText(value)}</${name}>`;

/** The RSS 2.0 document of a channel, its items in the order given. */
export function buildRss(channel: RssChannel): string {
  const latest = channel.items.reduce<Date | null>((max, item) => (max === null || item.date > max ? item.date : max), null);
  const items = channel.items.map((item) =>
    [
      "    <item>",
      element("title", item.title, "      "),
      element("link", item.link, "      "),
      `      <guid isPermaLink="true">${xmlText(item.link)}</guid>`,
      element("pubDate", rssDate(item.date), "      "),
      element("description", item.description, "      "),
      ...item.categories.map((category) => element("category", category, "      ")),
      "    </item>",
    ].join("\n"),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    element("title", channel.title, "    "),
    element("link", channel.link, "    "),
    element("description", channel.description, "    "),
    element("language", channel.language, "    "),
    `    <atom:link href="${xmlText(channel.self)}" rel="self" type="application/rss+xml"/>`,
    // The date of the newest entry: an empty feed has none to give.
    ...(latest ? [element("lastBuildDate", rssDate(latest), "    ")] : []),
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
