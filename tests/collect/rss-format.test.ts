import { describe, expect, it } from "vitest";
import { rssConnector, type ConnectorDeps } from "@/collect/connectors";
import type { SourceConfig } from "@/packs/schema";

const source: SourceConfig = {
  id: "show",
  name: "A show",
  url: "https://show.example.test/feed.xml",
  type: "rss",
  lang: "en",
  category: "video-podcast",
  method: "pull",
  owner: "someone",
  filter: "all",
};

function serving(body: string): ConnectorDeps {
  return { fetch: (async () => new Response(body, { status: 200 })) as typeof fetch, now: () => new Date("2026-12-08T12:00:00Z") };
}

async function formats(body: string) {
  const { entries } = await rssConnector(source, serving(body));
  return Object.fromEntries(entries.map((entry) => [entry.title, entry.format]));
}

describe("the format of feed entries", () => {
  it("reads RSS enclosures and Media RSS contents", async () => {
    const rss = `<?xml version="1.0"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title><link>https://show.example.test/</link><description>D</description>
<item><title>Episode</title><link>https://show.example.test/650/</link><enclosure url="https://cdn.example.test/650.mp3" length="1" type="audio/mpeg"/></item>
<item><title>Clip</title><link>https://show.example.test/clip</link><media:content url="https://cdn.example.test/clip.mp4" medium="video"/></item>
<item><title>Post</title><link>https://show.example.test/post</link><media:content url="https://cdn.example.test/cover.jpg" medium="image"/></item>
<item><title>Notes</title><link>https://show.example.test/release-notes/12</link></item>
</channel></rss>`;
    expect(await formats(rss)).toEqual({ Episode: "podcast", Clip: "video", Post: "article", Notes: "release" });
  });

  it("reads YouTube links and Atom enclosure links", async () => {
    const atom = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><id>x</id><updated>2026-12-01T00:00:00Z</updated>
<entry><title>Talk</title><id>1</id><updated>2026-12-01T00:00:00Z</updated><link rel="alternate" href="https://www.youtube.com/watch?v=abc"/></entry>
<entry><title>Audio</title><id>2</id><updated>2026-12-01T00:00:00Z</updated><link rel="alternate" href="https://show.example.test/2"/><link rel="enclosure" type="audio/mp4" href="https://cdn.example.test/2.m4a"/></entry>
</feed>`;
    expect(await formats(atom)).toEqual({ Talk: "video", Audio: "podcast" });
  });

  it("reads JSON Feed attachments", async () => {
    const json = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "T",
      items: [
        { id: "1", url: "https://show.example.test/1", title: "Ep", attachments: [{ url: "https://cdn.example.test/1.mp3", mime_type: "audio/mpeg" }] },
        { id: "2", url: "https://show.example.test/2", title: "Text" },
      ],
    });
    expect(await formats(json)).toEqual({ Ep: "podcast", Text: "article" });
  });
});
