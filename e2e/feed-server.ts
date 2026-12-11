import { createServer, type Server } from "node:http";
import { FEED_ITEMS, FEED_PORT } from "./constants";

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** An RSS 2.0 document whose items are dated relative to `now`, so the collector never finds them too old. */
export function renderFeed(now: Date): string {
  const items = FEED_ITEMS.map((item) => {
    const link = `http://127.0.0.1:${FEED_PORT}/articles/${item.slug}`;
    const published = new Date(now.getTime() - item.age * 60 * 60 * 1000).toUTCString();
    return [
      "    <item>",
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${link}</link>`,
      `      <guid>${link}</guid>`,
      `      <pubDate>${published}</pubDate>`,
      `      <description>Excerpt of ${escapeXml(item.slug)}.</description>`,
      "    </item>",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    "    <title>Smoke feed</title>",
    `    <link>http://127.0.0.1:${FEED_PORT}/</link>`,
    "    <description>Fixture feed of the end-to-end test.</description>",
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

/** Serves the feed at `/feed.xml` on the loopback interface only. Resolves once it is listening. */
export function startFeedServer(): Promise<Server> {
  const server = createServer((request, response) => {
    if (request.url === "/feed.xml") {
      response.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8" });
      response.end(renderFeed(new Date()));
    } else {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(FEED_PORT, "127.0.0.1", () => resolve(server));
  });
}

export function stopFeedServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
