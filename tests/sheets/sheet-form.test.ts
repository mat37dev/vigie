import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SheetForm, type SheetFormProps } from "@/components/sheet-form";
import { emptySheetForm } from "@/sheets/form";

// The server actions need a request; the form only passes them to React.
vi.mock("@/app/[locale]/app/inbox/actions", () => ({
  keep: async () => null,
  updateSheet: async () => null,
  returnToInbox: async () => undefined,
}));

const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8"));

function render(overrides: Partial<SheetFormProps> = {}): string {
  const props: SheetFormProps = {
    memberId: "ada",
    mode: "keep",
    locale: "en",
    itemId: 12,
    returnTo: "/en/app/inbox?pack=salesforce&page=2",
    axes: [
      { id: "plateforme", name: "Platform" },
      { id: "ia-agents", name: "AI and agents" },
    ],
    initial: emptySheetForm("en"),
    ...overrides,
  };
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(SheetForm, props),
    ),
  );
}

describe("SheetForm", () => {
  it("labels every control", () => {
    const markup = render();
    const ids = [...markup.matchAll(/<(?:input|textarea)(?![^>]*type="hidden")[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);

    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) {
      const labelled = markup.includes(`for="${id}"`) || new RegExp(`<label[^>]*>(?:(?!</label>).)*id="${id}"`).test(markup);
      expect(labelled, id).toBe(true);
    }
  });

  it("groups the radios and the criteria in fieldsets with a legend", () => {
    const markup = render();

    expect(markup.match(/<fieldset/g)).toHaveLength(4);
    expect(markup.match(/<legend/g)).toHaveLength(4);
    for (const legend of ["Language of the summary", "Reliability", "Impact", "Axis"]) {
      expect(markup).toContain(legend);
    }
  });

  it("shows the six criteria, the score and the pack's axes", () => {
    const markup = render({
      initial: { ...emptySheetForm("en"), evidence: true, freshness: true },
    });

    expect(markup.match(/type="checkbox"/g)).toHaveLength(6);
    expect(markup).toContain("Identity and legitimacy of the author");
    expect(markup).toContain("Cross-checked by two other sources");
    expect(markup).toContain("2 / 6");
    expect(markup).toContain("AI and agents");
    expect(markup).toContain('value="ia-agents"');
  });

  it("defaults the summary language to the interface language", () => {
    expect(render()).toMatch(/<input[^>]*value="en"[^>]*checked=""|<input[^>]*checked=""[^>]*value="en"/);
  });

  it("carries the item, the locale and the return path, and cancels to it", () => {
    const markup = render();

    expect(markup).toContain('name="item" value="12"');
    expect(markup).toContain('name="locale" value="en"');
    expect(markup).toContain('name="returnTo" value="/en/app/inbox?pack=salesforce&amp;page=2"');
    expect(markup).toContain('href="/en/app/inbox?pack=salesforce&amp;page=2"');
  });

  it("keeps a new item; edits a retained one and offers to put it back", () => {
    const keep = render();
    const edit = render({ mode: "edit" });

    expect(keep).toContain(">Keep<");
    expect(keep).not.toContain("Put back in the inbox");
    expect(edit).toContain(">Save<");
    expect(edit).toContain("Put back in the inbox");
  });

  it("starts from the given values", () => {
    const markup = render({
      initial: { ...emptySheetForm("fr"), summary: "A <b>summary</b>", tags: "lwc, flows", impact: "high" },
    });

    expect(markup).toContain("A &lt;b&gt;summary&lt;/b&gt;</textarea>");
    expect(markup).toContain('value="lwc, flows"');
    expect(markup).toMatch(/value="high"[^>]*checked=""|checked=""[^>]*value="high"/);
    expect(markup).not.toContain("<b>");
  });

  it("shows no error before the first submission", () => {
    const markup = render();

    expect(markup).not.toContain('role="alert"');
    expect(markup).not.toContain("aria-invalid");
  });

  it("saves with the keyboard through its main button, and says so", () => {
    for (const [mode, name] of [["keep", "Keep"], ["edit", "Save"]] as const) {
      const markup = render({ mode });

      expect(markup).toMatch(new RegExp(`<button(?=[^>]*name="intent")(?=[^>]*value="save")[^>]*>${name}<`));
      expect(markup).toContain(`works like the “${name}” button`);
    }
  });

  it("puts the item back with a form of its own, which sends no field of the sheet and asks before leaving", () => {
    const markup = render({ mode: "edit" });
    const form = /<form[^>]*id="sheet-return"[^>]*>.*?<\/form>/.exec(markup)?.[0] ?? "";

    expect(form).toContain("data-leaves");
    expect(form).toContain('name="item" value="12"');
    expect(form).toContain('name="returnTo"');
    expect(form).not.toContain("summary");
    expect(markup).toMatch(/<button[^>]*form="sheet-return"[^>]*>Put back in the inbox</);
    expect(render()).not.toContain("sheet-return");
  });
});
