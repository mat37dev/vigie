import { describe, expect, it } from "vitest";
import { canonicalUrl, cleanExcerpt, urlHash } from "@/collect/normalize";

describe("canonicalUrl", () => {
  it("drops tracking parameters, fragment and trailing slash, and lower-cases the host", () => {
    expect(canonicalUrl("https://Example.com/a/?utm_source=x&id=3#top")).toBe("https://example.com/a?id=3");
  });

  it("keeps the root path", () => {
    expect(canonicalUrl("https://example.com/")).toBe("https://example.com/");
  });

  it("unwraps Google redirects", () => {
    expect(canonicalUrl("https://www.google.com/url?rct=j&sa=t&url=https://www.lemagit.fr/actu/x&ct=ga")).toBe(
      "https://www.lemagit.fr/actu/x",
    );
  });

  it("rejects non-http(s) and invalid input", () => {
    expect(canonicalUrl("javascript:alert(1)")).toBeNull();
    expect(canonicalUrl("not a url")).toBeNull();
    expect(canonicalUrl("ftp://example.com/a")).toBeNull();
  });

  it("trims, drops default ports and keeps the order of remaining parameters", () => {
    expect(canonicalUrl("  HTTPS://Example.com:443/A/B/?b=2&UTM_Medium=x&a=1  ")).toBe(
      "https://example.com/A/B?b=2&a=1",
    );
  });

  it("removes every listed tracking parameter", () => {
    expect(canonicalUrl("https://example.com/p?fbclid=1&gclid=2&mc_cid=3&mc_eid=4&igshid=5&keep=6")).toBe(
      "https://example.com/p?keep=6",
    );
  });

  it("returns null when a Google redirect wraps a non-http(s) URL", () => {
    expect(canonicalUrl("https://www.google.com/url?url=javascript:alert(1)")).toBeNull();
  });
});

describe("urlHash", () => {
  it("is a SHA-256 hex digest", () => {
    expect(urlHash("https://example.com/a")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is stable and differs for different inputs", () => {
    expect(urlHash("https://example.com/a")).toBe(urlHash("https://example.com/a"));
    expect(urlHash("https://example.com/a")).not.toBe(urlHash("https://example.com/b"));
  });
});

describe("cleanExcerpt", () => {
  it("strips tags, script content and decodes entities", () => {
    expect(cleanExcerpt("<p>Hello&nbsp;<b>world</b></p>\n<script>x()</script><img src=x>")).toBe("Hello world");
  });

  it("truncates to the maximum length with an ellipsis", () => {
    const out = cleanExcerpt("a".repeat(600));
    expect(out).toHaveLength(500);
    expect(out.endsWith("…")).toBe(true);
  });

  it("does not split a surrogate pair when truncating", () => {
    const out = cleanExcerpt("😀".repeat(10), 5);
    expect(out).toBe("😀😀…");
  });

  it("drops a high surrogate left dangling by the cut", () => {
    const out = cleanExcerpt("😀".repeat(10), 4);
    expect(out).toBe("😀…");
    expect(out.isWellFormed()).toBe(true);
  });

  it("stays fast on hostile unclosed markup", () => {
    for (const hostile of ["<a".repeat(100_000), "<script ".repeat(40_000), "<style ".repeat(40_000), "<!--".repeat(40_000)]) {
      const started = performance.now();
      cleanExcerpt(hostile);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });

  it("decodes Latin-1 named entities common in French HTML", () => {
    expect(cleanExcerpt("r&eacute;sultats &agrave; la hausse &ndash; 3&nbsp;%")).toBe("résultats à la hausse – 3 %");
    expect(cleanExcerpt("&Eacute;t&eacute; &ccedil;a &oelig;uvre &euro; &copy; &reg; &deg; &ocirc; &uuml;")).toBe(
      "Été ça œuvre € © ® ° ô ü",
    );
  });

  it("leaves a space where a tag was removed", () => {
    expect(cleanExcerpt("<p>a</p><p>b</p><ul><li>c</li><li>d</li></ul>e<br>f")).toBe("a b c d e f");
  });

  it("does not re-interpret decoded entities as markup", () => {
    expect(cleanExcerpt("&lt;script&gt;alert(1)&lt;/script&gt; ok")).toBe("<script>alert(1)</script> ok");
  });

  it("handles empty input and comments", () => {
    expect(cleanExcerpt("")).toBe("");
    expect(cleanExcerpt("a <!-- hidden --> b")).toBe("a b");
  });

  it("drops style content and decodes numeric entities", () => {
    expect(cleanExcerpt("<style>p{color:red}</style>It&#39;s &#x41;&amp;&#66; &quot;ok&quot; &apos;")).toBe(
      "It's A&B \"ok\" '",
    );
  });
});
