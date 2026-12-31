import { describe, expect, it } from "vitest";
import {
  hasPublicFilters,
  parsePackId,
  parsePublicFilters,
  packQuestion,
  PACK_TABS,
  packTabs,
  publicDecisionPath,
  publicItemPath,
  publicPackPath,
  publicPackQuery,
  publicSelectionPath,
  publicSiteMethodPath,
  tabCurrent,
  publicTrendsPath,
  selectionRedirect,
} from "@/public/params";
import { makePack } from "../helpers/packs";

const AXES = ["components", "security"];

describe("parsePackId", () => {
  it("keeps a slug and refuses anything else", () => {
    expect(parsePackId("design-web")).toBe("design-web");
    expect(parsePackId("salesforce")).toBe("salesforce");
    for (const bad of ["", "Design", "a/b", "../x", "a--b", "-a", "a ", "a".repeat(101), undefined, 3, ["salesforce"]]) {
      expect(parsePackId(bad), String(bad)).toBeNull();
    }
  });
});

describe("parsePublicFilters", () => {
  it("keeps the known axis, tag, language and period", () => {
    expect(parsePublicFilters({ axis: "security", tag: "lwc", lang: "fr", period: "7d" }, AXES)).toEqual({
      axis: "security",
      tag: "lwc",
      lang: "fr",
      period: "7d",
    });
  });

  it("leaves out unknown, empty, malformed and repeated values", () => {
    expect(parsePublicFilters({ axis: "other", tag: "Not A Tag", lang: "de", period: "1y" }, AXES)).toEqual({});
    expect(parsePublicFilters({ axis: "", tag: "" }, AXES)).toEqual({});
    expect(parsePublicFilters({ tag: ["lwc", "apex"] }, AXES)).toEqual({ tag: "lwc" });
  });

  it("never carries the private author and review filters", () => {
    const filters = parsePublicFilters({ author: "alice", review: "todo", tag: "lwc" }, AXES);

    expect(filters).toEqual({ tag: "lwc" });
    expect(publicPackQuery({ ...filters, author: "alice", review: "todo" } as never)).toBe("tag=lwc");
  });
});

describe("hasPublicFilters", () => {
  it("says whether any filter is set", () => {
    expect(hasPublicFilters({})).toBe(false);
    expect(hasPublicFilters({ period: "30d" })).toBe(true);
  });
});

describe("publicSelectionPath", () => {
  it("writes only what differs from the default, always in the same order", () => {
    expect(publicSelectionPath("fr", "salesforce")).toBe("/fr/packs/salesforce/selection");
    expect(publicSelectionPath("en", "salesforce", { page: 1 })).toBe("/en/packs/salesforce/selection");
    expect(publicSelectionPath("en", "salesforce", { page: 3, period: "30d", lang: "en", tag: "lwc", axis: "security" })).toBe(
      "/en/packs/salesforce/selection?axis=security&tag=lwc&lang=en&period=30d&page=3",
    );
    expect(publicSelectionPath("fr", "salesforce", { axis: "ia-agents", page: 2 })).toBe(
      "/fr/packs/salesforce/selection?axis=ia-agents&page=2",
    );
  });
});

describe("publicPackPath", () => {
  it("is the news page of the pack, with the filters of its official feed", () => {
    expect(publicPackPath("fr", "salesforce")).toBe("/fr/packs/salesforce");
    expect(publicPackPath("en", "salesforce", { page: 1 })).toBe("/en/packs/salesforce");
    expect(publicPackPath("en", "salesforce", { page: 2, format: "video", axis: "security" })).toBe(
      "/en/packs/salesforce?axis=security&format=video&page=2",
    );
  });
});

describe("publicTrendsPath", () => {
  it("is the trends page of the pack", () => {
    expect(publicTrendsPath("fr", "salesforce")).toBe("/fr/packs/salesforce/trends");
  });
});

describe("publicSiteMethodPath", () => {
  it("leads to the method page shared by every pack", () => {
    expect(publicSiteMethodPath("en")).toBe("/en/method");
    expect(publicSiteMethodPath("fr")).toBe("/fr/method");
  });
});

describe("tabCurrent", () => {
  it("marks the tab of the page as the page, and only that one", () => {
    expect(tabCurrent("digests", "digests")).toBe("page");
    expect(tabCurrent("news", "digests")).toBeUndefined();
  });

  it("marks the tab of a page under it, such as the articles under the digests, as the current section", () => {
    expect(tabCurrent("digests", "digests", { under: true })).toBe("true");
    expect(tabCurrent("trends", "digests", { under: true })).toBeUndefined();
  });
});

describe("packTabs", () => {
  it("shows the decision tab only once the pack has a decision", () => {
    expect(packTabs({})).not.toContain("decision");
    expect(packTabs({})).toHaveLength(PACK_TABS.length - 1);
    const decision = { status: "draft" as const, date: "2027-03-30", text: { fr: "a", en: "a" }, evidence: [] };
    expect(packTabs({ decision })).toEqual([...PACK_TABS]);
  });

  it("leads to the decision page of the pack", () => {
    expect(publicDecisionPath("fr", "salesforce")).toBe("/fr/packs/salesforce/decision");
  });
});

describe("PACK_TABS", () => {
  it("lists the tabs of a pack in their order", () => {
    expect(PACK_TABS).toEqual(["news", "selection", "calendar", "digests", "trends", "method", "decision"]);
  });
});

describe("packQuestion", () => {
  it("gives the question in the language of the page, else the description", () => {
    const config = makePack("demo", []).config;
    expect(packQuestion(config, "en")).toBe("A pack");

    config.question = { fr: "Que choisir ?", en: "What to pick?" };
    expect(packQuestion(config, "fr")).toBe("Que choisir ?");
    expect(packQuestion(config, "en")).toBe("What to pick?");
  });
});

describe("selectionRedirect", () => {
  it("sends the old filtered addresses of a pack page to its selection, with the same query", () => {
    expect(selectionRedirect("/fr/packs/salesforce", "?tag=lwc&page=2")).toBe("/fr/packs/salesforce/selection?tag=lwc&page=2");
    expect(selectionRedirect("/en/packs/design-web", "?axis=ia&period=30d")).toBe("/en/packs/design-web/selection?axis=ia&period=30d");
    expect(selectionRedirect("/fr/packs/salesforce", "?lang=fr")).toBe("/fr/packs/salesforce/selection?lang=fr");
  });

  it("leaves the news page and its own filters alone", () => {
    expect(selectionRedirect("/fr/packs/salesforce", "")).toBeNull();
    expect(selectionRedirect("/fr/packs/salesforce", "?axis=ia-agents&format=video&page=2")).toBeNull();
  });

  it("leaves every other address alone", () => {
    expect(selectionRedirect("/fr/packs/salesforce/selection", "?tag=lwc")).toBeNull();
    expect(selectionRedirect("/fr/packs/salesforce/method", "?tag=lwc")).toBeNull();
    expect(selectionRedirect("/fr", "?tag=lwc")).toBeNull();
    expect(selectionRedirect("/de/packs/salesforce", "?tag=lwc")).toBeNull();
    expect(selectionRedirect("/fr/packs/Bad_Id", "?tag=lwc")).toBeNull();
  });
});

describe("publicItemPath", () => {
  it("is the item id under the locale", () => {
    expect(publicItemPath("fr", 42)).toBe("/fr/items/42");
  });
});
