import { describe, expect, it } from "vitest";
import { escapeMarkdown, groupByAxis, prefillBody, prefillItemIds, type PrefillItem } from "@/digests/prefill";

const item = (id: number, axis: string, title = `Item ${id}`, summary = `Summary ${id}.`): PrefillItem => ({
  id,
  title,
  axis,
  summary,
  decidedAt: new Date(Date.UTC(2026, 11, 7, id)),
});

const AXES = [{ id: "platform" }, { id: "ai" }, { id: "market" }];

describe("groupByAxis", () => {
  it("follows the order of the pack's axes and keeps the items in the order they were kept", () => {
    const groups = groupByAxis([item(1, "ai"), item(2, "platform"), item(3, "ai"), item(4, "market")], AXES);

    expect(groups.map((group) => [group.axis, group.items.map((entry) => entry.id)])).toEqual([
      ["platform", [2]],
      ["ai", [1, 3]],
      ["market", [4]],
    ]);
  });

  it("puts the axes no longer in the pack last, by id, and leaves out the empty ones", () => {
    const groups = groupByAxis([item(1, "zeta-old"), item(2, "beta-old"), item(3, "ai")], AXES);

    expect(groups.map((group) => group.axis)).toEqual(["ai", "beta-old", "zeta-old"]);
  });

  it("gives the cited items in the order of the body", () => {
    expect(prefillItemIds(groupByAxis([item(1, "ai"), item(2, "platform"), item(3, "ai")], AXES))).toEqual([2, 1, 3]);
  });
});

describe("escapeMarkdown", () => {
  it("escapes what Markdown would read as formatting and puts the text on one line", () => {
    expect(escapeMarkdown("[Beta] *new* <b>API</b> #1 `code`\nnext\\line")).toBe(
      "\\[Beta\\] \\*new\\* \\<b\\>API\\</b\\> \\#1 \\`code\\` next\\\\line",
    );
  });
});

describe("prefillBody", () => {
  const options = {
    axisName: (axis: string) => ({ platform: "Platform", ai: "AI and agents" })[axis] ?? axis,
    itemUrl: (id: number) => `https://vigie.example.org/en/items/${id}`,
    texts: { empty: "No item was kept this week." },
  };

  it("writes one heading per axis and one line per item, linking to its public page, with its summary", () => {
    const body = prefillBody(
      groupByAxis([item(1, "ai", "Agents [beta]", "Two lines\nof summary."), item(2, "platform")], AXES),
      options,
    );

    expect(body).toBe(
      [
        "## Platform",
        "",
        "- [Item 2](https://vigie.example.org/en/items/2): Summary 2.",
        "",
        "## AI and agents",
        "",
        "- [Agents \\[beta\\]](https://vigie.example.org/en/items/1): Two lines of summary.",
        "",
      ].join("\n"),
    );
  });

  it("says so when nothing was kept", () => {
    expect(prefillBody([], options)).toBe("No item was kept this week.\n");
  });
});
