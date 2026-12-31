import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DiscardReasons } from "@/components/discard-reasons";
import type { DiscardReason } from "@/inbox/reasons";

vi.mock("@/app/[locale]/app/inbox/actions", () => ({ giveReason: () => undefined }));

const labels = { group: "Why?", "off-topic": "Off-topic", redundant: "Redundant", shallow: "Shallow", outdated: "Outdated" };

function buttons(chosen: DiscardReason | null): string[] {
  const html = renderToStaticMarkup(createElement(DiscardReasons, { locale: "en", discardId: 12, chosen, labels }));
  expect(html).toContain('role="group" aria-label="Why?"');
  expect(html).toContain('name="id" value="12"');
  return html.match(/<button.*?<\/button>/g) ?? [];
}

describe("DiscardReasons", () => {
  it("offers the four reasons, each with its key, none pressed at first", () => {
    const all = buttons(null);
    expect(all).toHaveLength(4);
    for (const [index, button] of all.entries()) {
      expect(button).toContain('aria-pressed="false"');
      expect(button).toContain(`aria-keyshortcuts="${index + 1}"`);
    }
    expect(all[1]).toContain('value="redundant"');
  });

  it("marks the chosen one with a tick as well as its colour, and pressing it takes it back", () => {
    const all = buttons("shallow");
    expect(all[2]).toContain('aria-pressed="true"');
    expect(all[2]).toContain("✓");
    expect(all[2]).toContain('value=""');
    expect(all.filter((button) => button.includes("✓"))).toHaveLength(1);
  });
});
