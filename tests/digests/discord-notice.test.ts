import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DigestForm } from "@/components/digest-form";

const values = { title: "T", body: "B", lang: "en", items: [] };
const state = vi.hoisted(() => ({ current: null as unknown }));

// The server action needs a request; the form only passes it to React.
vi.mock("@/app/[locale]/app/digests/actions", () => ({ saveDigest: async () => null }));
// The answer of the server, as the form receives it after a save.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useActionState: () => [state.current, () => {}, false],
}));

const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8"));

function render(answer: unknown): string {
  state.current = answer;
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(DigestForm, { memberId: "ada", locale: "en", digestId: 7, published: true, initial: values, items: [] }),
    ),
  );
}

describe("the publish notice", () => {
  it("says the digest is published, and that the Discord message failed, without an alert", () => {
    const markup = render({ status: "done", digestId: 7, outcome: "published", discord: "failed", values });

    expect(markup).toContain('role="status"');
    expect(markup).not.toContain('role="alert"');
    expect(markup).toContain("Digest published: it now has its public page.");
    expect(markup).toContain("The Discord message could not be sent: share the link by hand");
  });

  it("says nothing of Discord when the message went out or no webhook is set", () => {
    for (const discord of ["sent", "off", undefined]) {
      const markup = render({ status: "done", digestId: 7, outcome: "published", discord, values });

      expect(markup).toContain("Digest published: it now has its public page.");
      expect(markup).not.toContain("Discord");
    }
  });
});
