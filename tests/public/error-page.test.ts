import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MemberError from "@/app/[locale]/app/error";
import PublicError from "@/app/[locale]/error";
import { enclosingPackPath } from "@/public/enclosing-pack";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";

const address = vi.hoisted(() => ({ path: "/fr" }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => address.path,
}));

/** What the browser receives of a failed query, in development at least. */
const failure = Object.assign(new Error('Failed query: select "secret" from "item"'), { digest: "123456789" });

function render(page: typeof PublicError, locale: "fr" | "en"): string {
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages: locale === "fr" ? fr : en } as unknown as ComponentProps<typeof NextIntlClientProvider>,
      createElement(page, { error: failure, retry: () => undefined }),
    ),
  ).replaceAll("&#x27;", "'");
}

beforeEach(() => {
  address.path = "/fr";
});

describe("enclosingPackPath", () => {
  it("is the news page of the pack a page belongs to", () => {
    expect(enclosingPackPath("/fr/packs/salesforce/selection")).toBe("/fr/packs/salesforce");
    expect(enclosingPackPath("/en/packs/design-web/articles/a-post")).toBe("/en/packs/design-web");
  });

  it("is null on the news page itself, which would link to itself", () => {
    expect(enclosingPackPath("/fr/packs/salesforce")).toBeNull();
    expect(enclosingPackPath("/fr/packs/salesforce/")).toBeNull();
  });

  it("is null outside of the packs", () => {
    for (const path of ["/fr", "/fr/items/12", "/fr/app/packs/x/y", "/"]) {
      expect(enclosingPackPath(path), path).toBeNull();
    }
  });
});

describe("the public error page", () => {
  it("says so in the language of the page, under the public header, with a way to try again and one home", () => {
    for (const [locale, messages] of [["fr", fr], ["en", en]] as const) {
      const markup = render(PublicError, locale);

      expect(markup).toContain(`>${messages.ErrorPage.title}</h1>`);
      expect(markup).toMatch(new RegExp(`<button type="button"[^>]*>${messages.ErrorPage.retry}</button>`));
      expect(markup).toMatch(new RegExp(`<a [^>]*href="/${locale}"[^>]*>${messages.ErrorPage.home}</a>`));
      expect(markup).toContain(`<nav class="flex flex-wrap gap-x-6" aria-label="${messages.Public.navigation}">`);
      expect(markup).toContain(`href="/${locale}/method"`);
    }
  });

  it("links to the pack of a page of a pack", () => {
    address.path = "/fr/packs/salesforce/selection";
    expect(render(PublicError, "fr")).toMatch(
      new RegExp(`<a [^>]*href="/fr/packs/salesforce"[^>]*>${fr.ErrorPage.pack}</a>`),
    );

    address.path = "/fr/items/12";
    expect(render(PublicError, "fr")).not.toContain(fr.ErrorPage.pack);
  });

  it("shows nothing of the error itself", () => {
    const markup = render(PublicError, "fr") + render(MemberError, "fr");

    for (const detail of ["Failed query", "select", "secret", failure.digest]) {
      expect(markup).not.toContain(detail);
    }
  });
});

describe("the error page of the member area", () => {
  it("leads back to the tasks of the day, without a second header", () => {
    const markup = render(MemberError, "en");

    expect(markup).toContain(`>${en.ErrorPage.title}</h1>`);
    expect(markup).toMatch(new RegExp(`<a [^>]*href="/en/app/today"[^>]*>${en.ErrorPage.today}</a>`));
    expect(markup).not.toContain("<header");
  });
});
