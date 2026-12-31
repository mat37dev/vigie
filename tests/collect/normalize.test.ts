import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalUrl, cleanExcerpt, formerUrlHashes, urlHash } from "@/collect/normalize";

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

  it("unwraps Google redirects that use the q parameter or the bare domain", () => {
    expect(canonicalUrl("https://www.google.com/url?q=https://example.com/a?id=3&sa=U")).toBe(
      "https://example.com/a?id=3",
    );
    expect(canonicalUrl("https://google.com/url?rct=j&url=https://example.com/b/&ct=ga")).toBe("https://example.com/b");
  });

  it("drops the tracking parameters of the address inside a Google redirect", () => {
    expect(canonicalUrl("https://www.google.com/url?url=https%3A%2F%2Fexample.com%2Fc%3Futm_source%3Dx%26id%3D1")).toBe(
      "https://example.com/c?id=1",
    );
  });

  it("leaves other Google addresses alone", () => {
    expect(canonicalUrl("https://www.google.com/search?url=https://example.com/a")).toBe(
      "https://www.google.com/search?url=https://example.com/a",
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

  it("removes the parameters of the marketing tools, whatever their case", () => {
    expect(
      canonicalUrl("https://example.com/p?_hsenc=1&_hsmi=2&mkt_tok=3&trk=4&cmp=5&sc_channel=6&SC_Campaign=7&TRK=8&keep=9"),
    ).toBe("https://example.com/p?keep=9");
  });

  it("keeps the parameters whose name only looks like a tracking one", () => {
    const url = "https://example.com/p?track=1&trkid=2&cmpid=3&scope=4&sc=5&hsmi=6";
    expect(canonicalUrl(url)).toBe(url);
  });

  it("keeps the scheme and the www of the link", () => {
    expect(canonicalUrl("http://www.example.com/a?trk=1")).toBe("http://www.example.com/a");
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

  it("ignores the scheme and the www", () => {
    const hash = urlHash("https://example.com/a?id=3");
    expect(urlHash("http://example.com/a?id=3")).toBe(hash);
    expect(urlHash("https://www.example.com/a?id=3")).toBe(hash);
    expect(urlHash("http://www.example.com/a?id=3")).toBe(hash);
  });

  it("ignores only a leading www that is a subdomain", () => {
    expect(urlHash("https://www2.example.com/a")).not.toBe(urlHash("https://example.com/a"));
    expect(urlHash("https://blog.www.example.com/a")).not.toBe(urlHash("https://blog.example.com/a"));
    expect(urlHash("https://www.com/a")).not.toBe(urlHash("https://com/a"));
  });

  it("tells ports, paths and parameters apart", () => {
    const hash = urlHash("https://example.com/a");
    for (const other of ["http://example.com:8080/a", "https://example.com/A", "https://example.com/a?id=1"]) {
      expect(urlHash(other)).not.toBe(hash);
    }
  });

  it("gives a link stored with a tracking parameter the hash of the link without it", () => {
    expect(urlHash("https://example.com/a?trk=1&id=3")).toBe(urlHash("https://example.com/a?id=3"));
  });
});

describe("formerUrlHashes", () => {
  const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

  it("finds the link as it was stored when the scheme, the www and fewer parameters counted", () => {
    const former = formerUrlHashes("http://www.example.com/a/?trk=1&utm_source=x&id=3");
    expect(former).toContain(sha256("http://www.example.com/a?trk=1&id=3"));
    expect(former).toContain(sha256("https://www.example.com/a?id=3"));
    expect(former).toContain(sha256("http://example.com/a?id=3"));
  });

  it("leaves out the current hash", () => {
    expect(formerUrlHashes("https://example.com/a")).not.toContain(urlHash("https://example.com/a"));
  });

  it("unwraps a Google redirect, as the canonical form does", () => {
    expect(formerUrlHashes("https://www.google.com/url?url=https://www.example.com/a")).toContain(
      sha256("https://www.example.com/a"),
    );
  });

  it("finds nothing for what is not an http(s) link", () => {
    expect(formerUrlHashes("mailto:a@example.com")).toEqual([]);
  });
});

describe("cleanExcerpt", () => {
  it("strips tags, script content and decodes entities", () => {
    expect(cleanExcerpt("<p>Hello&nbsp;<b>world</b></p>\n<script>x()</script><img src=x>")).toBe("Hello world");
  });

  it("removes inline formatting without leaving a gap before punctuation", () => {
    expect(cleanExcerpt("<b>Salesforce</b>, Inc. and <em>Salesforce</em>'s plan")).toBe(
      "Salesforce, Inc. and Salesforce's plan",
    );
    expect(cleanExcerpt('a <a href="https://example.com">link</a>.')).toBe("a link.");
  });

  it("still separates the text of block elements", () => {
    expect(cleanExcerpt("<p>One</p><p>Two</p><br>Three<li>Four</li>")).toBe("One Two Three Four");
    // A tag whose name only starts like an inline one is a block.
    expect(cleanExcerpt("x<blockquote>y</blockquote>z<br/>w<body>v")).toBe("x y z w v");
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
