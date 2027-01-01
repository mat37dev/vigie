import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ShareButton } from "@/components/share-button";
import { shareLink } from "@/public/share";

const link = { title: "Agentforce in Flow", url: "https://vigie.example.org/en/items/12" };
const failure = (name: string) => async () => {
  throw new DOMException("no", name);
};

/** A browser whose clipboard keeps what it is given. */
function browser(share?: (data: ShareData) => Promise<void>) {
  const copied: string[] = [];
  return { copied, share, clipboard: { writeText: async (text: string) => void copied.push(text) } };
}

describe("shareLink", () => {
  it("opens the share sheet with the title and the link, and nothing else", async () => {
    const share = vi.fn(async () => {});
    const target = browser(share);

    expect(await shareLink(link, target)).toBe("shared");
    expect(share).toHaveBeenCalledExactlyOnceWith(link);
    expect(target.copied).toEqual([]);
  });

  it("calls the browser on its own object, as it requires", async () => {
    const target = {
      ...browser(),
      async share(this: unknown) {
        if (this !== target) throw new TypeError("Illegal invocation");
      },
    };

    expect(await shareLink(link, target)).toBe("shared");
  });

  it("copies the link alone where there is no share sheet", async () => {
    const target = browser();

    expect(await shareLink(link, target)).toBe("copied");
    expect(target.copied).toEqual([link.url]);
  });

  it.each([
    ["the visitor closes the sheet", "AbortError"],
    ["a sheet is already open", "InvalidStateError"],
  ])("copies nothing when %s", async (_case, name) => {
    const target = browser(failure(name));

    expect(await shareLink(link, target)).toBe("cancelled");
    expect(target.copied).toEqual([]);
  });

  it("copies the link when the share sheet cannot open", async () => {
    const target = browser(failure("NotAllowedError"));

    expect(await shareLink(link, target)).toBe("copied");
    expect(target.copied).toEqual([link.url]);
  });

  it("says when the clipboard is refused, or missing as on a site without HTTPS", async () => {
    expect(await shareLink(link, { clipboard: { writeText: failure("NotAllowedError") } })).toBe("refused");
    expect(await shareLink(link, {})).toBe("refused");
  });
});

describe("the share button, as the server renders it", () => {
  const markup = renderToStaticMarkup(
    createElement(ShareButton, { ...link, texts: { share: "Share", copied: "Link copied.", refused: "Copy this link:" } }),
  );

  // It does nothing without its script: before it runs, or when it never does, the button keeps its room but is not shown.
  it("is out of sight and out of reach until its script runs", () => {
    expect(markup).toMatch(/<button type="button"[^>]*class="[^"]*\binvisible\b[^"]*"[^>]*>Share<\/button>/);
  });

  it("has an empty live region, ready to announce the copy", () => {
    expect(markup).toMatch(/<span role="status"[^>]*><\/span>/);
    // A region that is not displayed while empty may not be announced when it fills.
    expect(markup).not.toMatch(/role="status"[^>]*hidden/);
    expect(markup).not.toContain("<input");
  });
});
