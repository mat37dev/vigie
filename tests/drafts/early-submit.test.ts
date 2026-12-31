import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ArticleForm } from "@/components/article-form";
import { DigestForm } from "@/components/digest-form";
import { NewArticleForm } from "@/components/new-article-form";
import { SheetForm } from "@/components/sheet-form";
import { emptySheetForm } from "@/sheets/form";

// The server actions need a request; the forms only pass them to React.
vi.mock("@/app/[locale]/app/articles/actions", () => ({ saveArticle: async () => null, createArticle: async () => null }));
vi.mock("@/app/[locale]/app/digests/actions", () => ({ saveDigest: async () => null }));
vi.mock("@/app/[locale]/app/inbox/actions", () => ({ keep: async () => null, updateSheet: async () => null, returnToInbox: async () => undefined }));

const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8"));
const initial = { title: "T", slug: "t", body: "B", lang: "en", items: [] };
const article = { memberId: "ada", locale: "en", articleId: 4, addressPrefix: "/a/", initial, items: [], candidates: [] };
const digest = { memberId: "ada", locale: "en", digestId: 7, initial, items: [] };
const sheet = { memberId: "ada", locale: "en", itemId: 12, returnTo: "/en/app/inbox", axes: [{ id: "a", name: "A" }], initial: emptySheetForm("en") };

const forms: [string, ReactElement, number][] = [
  ["a draft article", createElement(ArticleForm, { ...article, published: false }), 2],
  ["a published article", createElement(ArticleForm, { ...article, published: true }), 1],
  ["a draft digest", createElement(DigestForm, { ...digest, published: false }), 2],
  ["a published digest", createElement(DigestForm, { ...digest, published: true }), 1],
  ["the sheet of a new item", createElement(SheetForm, { ...sheet, mode: "keep" }), 1],
  ["the sheet of a kept item", createElement(SheetForm, { ...sheet, mode: "edit" }), 2],
  ["a new article", createElement(NewArticleForm, { locale: "en", packId: "smoke", memberId: "ada" }), 1],
];

// These forms are sent by a script. Before it runs, the browser would send them itself: a GET, with the whole text in
// the address. With every submit button disabled it sends nothing, not even with Enter.
describe("a form with a local draft, as the server renders it", () => {
  it.each(forms)("cannot be sent before the page is ready: %s", (_name, form, count) => {
    const markup = renderToString(
      createElement(NextIntlClientProvider, { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>, form),
    );
    // A button without a type submits too.
    const submits = [...markup.matchAll(/<button\b[^>]*>/g)].map(([tag]) => tag).filter((tag) => !tag.includes('type="button"'));

    expect(submits).toHaveLength(count);
    for (const tag of submits) {
      expect(tag).toContain('disabled=""');
    }
  });

  // React would replace what is typed there by the saved text when it takes the page over.
  it.each(forms.slice(0, 6))("does not take a text that would be lost: %s", (_name, form) => {
    const markup = renderToString(
      createElement(NextIntlClientProvider, { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>, form),
    );

    expect(markup).toMatch(/<textarea\b[^>]*readOnly=""/i);
  });

  it("takes nothing in any text field of a sheet", () => {
    const markup = renderToString(
      createElement(NextIntlClientProvider, { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>, forms[4][1]),
    );
    const fields = [...markup.matchAll(/<(?:textarea|input\b[^>]*type="text")[^>]*>/g)].map(([tag]) => tag);

    expect(fields).toHaveLength(4);
    for (const tag of fields) {
      expect(tag).toMatch(/readOnly=""/i);
    }
  });
});
