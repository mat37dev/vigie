import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DigestForm, type DigestFormProps } from "@/components/digest-form";

// The server action needs a request; the form only passes it to React.
vi.mock("@/app/[locale]/app/digests/actions", () => ({ saveDigest: async () => null }));

const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8"));

function render(overrides: Partial<DigestFormProps> = {}): string {
  const props: DigestFormProps = {
    memberId: "ada",
    locale: "en",
    digestId: 7,
    published: false,
    initial: { title: "Salesforce: week of December 7, 2026", body: "## Platform\n\n- One", lang: "en", items: ["12", "13"] },
    items: [
      { id: "12", title: "Release notes", axis: "Platform", retained: true },
      { id: "13", title: "Agents <beta>", axis: "AI and agents", retained: false },
    ],
    ...overrides,
  };
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(DigestForm, props),
    ),
  );
}

describe("DigestForm", () => {
  it("labels every control", () => {
    const markup = render();
    const ids = [...markup.matchAll(/<(?:input|textarea)(?![^>]*type="hidden")[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);

    expect(ids).toEqual(["digest-title", "digest-lang-fr", "digest-lang-en", "digest-body"]);
    for (const id of ids) {
      const labelled = markup.includes(`for="${id}"`) || new RegExp(`<label[^>]*>(?:(?!</label>).)*id="${id}"`).test(markup);
      expect(labelled, id).toBe(true);
    }
  });

  it("sends the cited items in their order and marks those no longer kept", () => {
    const markup = render();

    expect([...markup.matchAll(/name="items" value="(\d+)"/g)].map((m) => m[1])).toEqual(["12", "13"]);
    expect(markup).toContain("Agents &lt;beta&gt;");
    expect(markup).toContain("No longer kept");
    expect(markup).toContain('disabled="" aria-label="Move up: Release notes"');
  });

  it("renders the live region of the local draft empty, before the first field, and says how to save", () => {
    const markup = render();

    expect(markup.indexOf('role="status" tabindex="-1"></div>')).toBeGreaterThan(-1);
    expect(markup.indexOf('role="status" tabindex="-1"></div>')).toBeLessThan(markup.indexOf('name="title"'));
    expect(markup).not.toContain("Restore the draft");
    expect(markup).toContain("Ctrl+S (Cmd+S on a Mac) saves without publishing.");
  });

  it("offers to publish a draft, the main action, and to save it", () => {
    const markup = render();

    expect(markup).toMatch(/value="publish" disabled="" class="[^"]*bg-signal[^"]*" name="intent">Publish/);
    expect(markup).toMatch(/value="save" disabled="" class="[^"]*border-ink[^"]*" name="intent">Save the draft/);
    expect(markup).not.toContain("Save the correction");
  });

  it("saves a correction of a published digest", () => {
    const markup = render({ published: true });

    expect(markup).toContain("Save the correction");
    expect(markup).not.toContain('value="publish"');
  });

  it("starts in the language of the digest, with the text and its length", () => {
    const markup = render({ initial: { title: "T", body: "Texte", lang: "fr", items: [] }, items: [] });

    expect(markup).toMatch(/id="digest-lang-fr"[^>]*checked=""/);
    expect(markup).toContain(">Texte</textarea>");
    expect(markup).toContain("5 / 20,000 characters");
    expect(markup).toContain("No item cited.");
  });
});
