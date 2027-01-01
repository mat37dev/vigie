import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type ConflictField, SaveConflict } from "@/components/save-conflict";
import type { ConflictStep } from "@/components/use-form-draft";

const messagesOf = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));

const field = (name: string, text: string): ConflictField => ({ name, label: `The ${name}`, text });

function render({ locale = "en", savedBy = "Bob" as string | null, step = "open" as ConflictStep } = {}): string {
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages: messagesOf(locale), timeZone: "Europe/Paris" } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(SaveConflict, {
        conflict: { version: "a-1", savedBy, savedAt: new Date("2026-12-09T09:00:00Z"), published: false, saved: {}, step },
        mine: [field("title", "Same"), field("body", "Mine"), field("tags", "lwc")],
        theirs: [field("title", "Same"), field("body", "<b>Theirs</b>"), field("tags", "")],
        note: "A note.",
        noticeRef: createRef<HTMLDivElement>(),
        pending: false,
        replaceTheirs: () => {},
        takeTheirs: () => {},
      }),
    ),
  );
}

describe("SaveConflict", () => {
  it("says who saved, shows only what differs, as text, and offers the two choices", () => {
    const markup = render();

    expect(markup).toContain("Bob saved a newer version on December 9, 2026");
    expect([...markup.matchAll(/data-theirs="(\w+)"/g)].map((match) => match[1])).toEqual(["body", "tags"]);
    expect(markup).toContain("&lt;b&gt;Theirs&lt;/b&gt;");
    expect(markup).toContain("Empty");
    expect(markup).toContain("A note.");
    // Neither may be the button that Enter presses in a field of the form.
    expect(markup.match(/<button type="button"/g)).toHaveLength(2);
    expect(markup).not.toContain('type="submit"');
  });

  it("names nobody when it is not known who saved", () => {
    expect(render({ savedBy: null })).toContain("Another member saved a newer version");
    expect(render({ savedBy: null, locale: "fr" })).toContain("Un autre membre a enregistré une version plus récente");
    expect(render({ savedBy: null, locale: "fr", step: "taken" })).toContain("par un autre membre");
  });

  it("only says what the form shows once the conflict is settled", () => {
    for (const step of ["loaded", "taken"] as const) {
      const markup = render({ step });
      expect(markup).toContain("Bob");
      expect(markup).not.toContain("<button");
    }
  });
});
