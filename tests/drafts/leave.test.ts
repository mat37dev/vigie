import { redirect } from "next/navigation";
import { describe, expect, it } from "vitest";
import { isSaveShortcut, leavesPage, redirectsTo } from "@/drafts/leave";

const here = "https://vigie.example/fr/app/articles/4";
const link = (href: string, extra: { target?: string; download?: boolean } = {}) => ({ href, target: "", download: false, ...extra });
const click = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };

describe("leavesPage", () => {
  it("is true for a link to another page of the site", () => {
    expect(leavesPage(link("https://vigie.example/fr/app/inbox"), click, here)).toBe(true);
    expect(leavesPage(link("https://vigie.example/fr/app/articles?pack=salesforce"), click, here)).toBe(true);
    expect(leavesPage(link(`${here}?a=1`, { target: "_self" }), click, here)).toBe(true);
  });

  it("is false when the page stays open", () => {
    expect(leavesPage(link(`${here}#article-title`), click, here)).toBe(false);
    expect(leavesPage(link("https://vigie.example/fr", { target: "_blank" }), click, here)).toBe(false);
    expect(leavesPage(link("https://vigie.example/fr", { download: true }), click, here)).toBe(false);
    expect(leavesPage(link("mailto:someone@example.org"), click, here)).toBe(false);
    for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"] as const) {
      expect(leavesPage(link("https://vigie.example/fr"), { ...click, [key]: true }, here), key).toBe(false);
    }
    expect(leavesPage(link("https://vigie.example/fr"), { ...click, button: 1 }, here)).toBe(false);
  });

  it("leaves another site to the browser, which asks by itself", () => {
    expect(leavesPage(link("https://example.org/"), click, here)).toBe(false);
  });
});

describe("isSaveShortcut", () => {
  const press = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>>) =>
    isSaveShortcut({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...held });

  it("is Ctrl+S or Cmd+S, Caps Lock included", () => {
    expect(press("s", { ctrlKey: true })).toBe(true);
    expect(press("s", { metaKey: true })).toBe(true);
    expect(press("S", { ctrlKey: true })).toBe(true);
  });

  it("is nothing else", () => {
    expect(press("s", {})).toBe(false);
    expect(press("s", { ctrlKey: true, shiftKey: true })).toBe(false);
    // AltGr+S writes a letter on some keyboards, and reports Ctrl+Alt.
    expect(press("s", { ctrlKey: true, altKey: true })).toBe(false);
    expect(press("d", { ctrlKey: true })).toBe(false);
  });
});

describe("redirectsTo", () => {
  // Thrown by Next.js itself: a new version that writes its redirects another way must fail here.
  const redirection = (path: string) => {
    try {
      redirect(path);
    } catch (error) {
      return error;
    }
  };

  it("knows the page a save leads to, whatever its search", () => {
    expect(redirectsTo(redirection("/fr/app/inbox"), "/fr/app/inbox")).toBe(true);
    expect(redirectsTo(redirection("/fr/app/inbox?pack=a;b&q=%C3%A9"), "/fr/app/inbox?pack=a;b&q=é")).toBe(true);
  });

  it("is false for the login page, and for what is not a redirect", () => {
    expect(redirectsTo(redirection("/fr/login"), "/fr/app/inbox")).toBe(false);
    expect(redirectsTo(new Error("network"), "/fr/app/inbox")).toBe(false);
    expect(redirectsTo(Object.assign(new Error("x"), { digest: "123" }), "/fr/app/inbox")).toBe(false);
    expect(redirectsTo(undefined, "/fr/app/inbox")).toBe(false);
  });
});
