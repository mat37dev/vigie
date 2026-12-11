import { describe, expect, it } from "vitest";
import { errorPreview, formatDate, formatDateTime, formatList, localized } from "@/inbox/format";

describe("formatDate", () => {
  it("shows the Paris day for an instant near midnight UTC", () => {
    // 23:30 UTC on 7 December is 00:30 on 8 December in Paris (UTC+1 in winter).
    const winter = new Date(Date.UTC(2026, 11, 7, 23, 30));
    // 22:30 UTC on 30 June is 00:30 on 1 July in Paris (UTC+2 in summer).
    const summer = new Date(Date.UTC(2026, 5, 30, 22, 30));

    expect(formatDate(winter, "en")).toBe("Dec 8, 2026");
    expect(formatDate(winter, "fr")).toBe("8 déc. 2026");
    expect(formatDate(summer, "en")).toBe("Jul 1, 2026");
    // Just before the Paris midnight it is still the previous day.
    expect(formatDate(new Date(Date.UTC(2026, 11, 7, 22, 59)), "en")).toBe("Dec 7, 2026");
  });
});

describe("formatDateTime", () => {
  it("shows the Paris time and the zone name", () => {
    const date = new Date(Date.UTC(2026, 11, 8, 20, 7));

    expect(formatDateTime(date, "fr")).toMatch(/^8 déc\. 2026,? 21:07 UTC\+1$/);
    expect(formatDateTime(date, "en")).toMatch(/^Dec 8, 2026,? 9:07\sPM\sGMT\+1$/);
  });
});

describe("localized", () => {
  it("picks English for en and French otherwise", () => {
    const value = { fr: "Bonjour", en: "Hello" };

    expect(localized(value, "en")).toBe("Hello");
    expect(localized(value, "fr")).toBe("Bonjour");
    expect(localized(value, "de")).toBe("Bonjour");
  });
});

describe("errorPreview", () => {
  it("keeps a short one-line error whole", () => {
    expect(errorPreview("HTTP 503")).toEqual({ preview: "HTTP 503", truncated: false });
  });

  it("keeps the first line of a multi-line error and flags the rest", () => {
    expect(errorPreview("first line\nsecond line")).toEqual({ preview: "first line", truncated: true });
  });

  it("cuts a long line", () => {
    const result = errorPreview("x".repeat(1217));

    expect(result.preview).toBe(`${"x".repeat(100)}…`);
    expect(result.truncated).toBe(true);
  });
});

describe("formatList", () => {
  it("joins names the way the locale does", () => {
    expect(formatList(["Alpha"], "en")).toBe("Alpha");
    expect(formatList(["Alpha", "Beta", "Gamma"], "en")).toBe("Alpha, Beta, and Gamma");
    expect(formatList(["Alpha", "Beta", "Gamma"], "fr")).toBe("Alpha, Beta et Gamma");
  });
});
