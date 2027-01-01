import { describe, expect, it } from "vitest";
import { oneLine, publicAddress, publicItemMetadata, publicMetadata, siteOrigin } from "@/public/metadata";
import { publicItemPath, publicSelectionPath } from "@/public/params";

describe("siteOrigin", () => {
  it("takes SITE_URL, else BETTER_AUTH_URL, else the local server, keeping the origin only", () => {
    expect(siteOrigin({ SITE_URL: "https://vigie.example.org/some/path", BETTER_AUTH_URL: "https://auth.example.org" })).toBe(
      "https://vigie.example.org",
    );
    expect(siteOrigin({ BETTER_AUTH_URL: "https://auth.example.org/" })).toBe("https://auth.example.org");
    expect(siteOrigin({})).toBe("http://localhost:3000");
  });

  it("skips a value that is not an http(s) address", () => {
    expect(siteOrigin({ SITE_URL: "not a url", BETTER_AUTH_URL: "https://auth.example.org" })).toBe("https://auth.example.org");
    expect(siteOrigin({ SITE_URL: "javascript:alert(1)" })).toBe("http://localhost:3000");
  });
});

describe("oneLine", () => {
  it("turns line breaks and runs of spaces into single spaces", () => {
    expect(oneLine("  Line one.\nLine   two.\r\n")).toBe("Line one. Line two.");
  });
});

describe("publicAddress", () => {
  it("is the canonical address of the page", () => {
    const item = { id: 12, title: "Title", summary: "Summary" };
    const address = publicAddress(publicItemPath("fr", 12), "https://vigie.example.org");

    expect(address).toBe("https://vigie.example.org/fr/items/12");
    expect(publicItemMetadata("fr", item, "https://vigie.example.org").alternates?.canonical).toBe(address);
  });
});

describe("publicMetadata", () => {
  it("gives the title, the description, the canonical address, both locales, Open Graph and a summary card", () => {
    const metadata = publicMetadata({
      locale: "en",
      pathFor: (locale) => publicSelectionPath(locale, "salesforce", { tag: "lwc" }),
      title: "Salesforce · Vigie",
      description: "What changed\nin the platform.",
      type: "website",
      origin: "https://vigie.example.org",
    });

    expect(metadata).toEqual({
      title: "Salesforce · Vigie",
      description: "What changed in the platform.",
      alternates: {
        canonical: "https://vigie.example.org/en/packs/salesforce/selection?tag=lwc",
        languages: {
          fr: "https://vigie.example.org/fr/packs/salesforce/selection?tag=lwc",
          en: "https://vigie.example.org/en/packs/salesforce/selection?tag=lwc",
        },
      },
      openGraph: {
        title: "Salesforce · Vigie",
        description: "What changed in the platform.",
        type: "website",
        locale: "en_US",
        alternateLocale: ["fr_FR"],
        url: "https://vigie.example.org/en/packs/salesforce/selection?tag=lwc",
        siteName: "Vigie",
      },
      twitter: { card: "summary", title: "Salesforce · Vigie", description: "What changed in the platform." },
    });
  });
});

describe("publicMetadata with a preview image", () => {
  const metadata = publicMetadata({
    locale: "fr",
    pathFor: (locale) => `/${locale}/packs/crm?axis=ai`,
    title: "CRM · Vigie",
    description: "D",
    type: "website",
    preview: { path: "/fr/packs/crm", texts: { title: "CRM", text: "Où investir ?" } },
    origin: "https://vigie.example.org",
  });
  const url = "https://vigie.example.org/fr/packs/crm/preview.png";

  it("announces the image with its absolute address, its size and its alternative text", () => {
    expect(metadata.openGraph?.images).toEqual([
      { url, type: "image/png", width: 1200, height: 630, alt: "Vigie · CRM · Où investir ?" },
    ]);
  });

  it("asks for the large card, with the same image", () => {
    expect(metadata.twitter).toEqual({
      card: "summary_large_image",
      title: "CRM · Vigie",
      description: "D",
      images: [{ url, alt: "Vigie · CRM · Où investir ?" }],
    });
  });
});

describe("publicItemMetadata", () => {
  it("uses the item's title and its summary on one line, as an article at the item's address", () => {
    const metadata = publicItemMetadata(
      "fr",
      { id: 42, title: "A kept post", summary: "What changed.\nWhy it matters." },
      "https://vigie.example.org",
    );

    expect(metadata.title).toBe("A kept post · Vigie");
    expect(metadata.description).toBe("What changed. Why it matters.");
    expect(metadata.alternates).toEqual({
      canonical: "https://vigie.example.org/fr/items/42",
      languages: { fr: "https://vigie.example.org/fr/items/42", en: "https://vigie.example.org/en/items/42" },
    });
    expect(metadata.openGraph).toMatchObject({
      title: "A kept post · Vigie",
      description: "What changed. Why it matters.",
      type: "article",
      locale: "fr_FR",
      url: "https://vigie.example.org/fr/items/42",
    });
    expect(metadata.twitter).toEqual({ card: "summary", title: "A kept post · Vigie", description: "What changed. Why it matters." });
  });
});
