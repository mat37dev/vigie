import { describe, expect, it } from "vitest";
import { matchItem } from "@/collect/filter";
import type { PackConfig } from "@/packs/schema";

function makePack(overrides: Partial<PackConfig> = {}): PackConfig {
  return {
    id: "test",
    name: { fr: "Test", en: "Test" },
    description: { fr: "Test", en: "Test" },
    terms: ["Salesforce", "Agentforce"],
    axes: [
      {
        id: "ia-agents",
        name: { fr: "IA", en: "AI" },
        keywords: { fr: ["agents IA"], en: ["Agentforce", "AI agent*"] },
        queries: [],
      },
      {
        id: "marche",
        name: { fr: "Marché", en: "Market" },
        keywords: { fr: ["résultats"], en: ["earnings"] },
        queries: [],
      },
      {
        id: "plateforme",
        name: { fr: "Plateforme", en: "Platform" },
        keywords: { fr: [], en: ["Flow"] },
        queries: [],
      },
    ],
    tags: [],
    ...overrides,
  };
}

const pack = makePack();
const item = (title: string, excerpt = "") => ({ title, excerpt });

describe("matchItem", () => {
  it("matches an axis keyword", () => {
    expect(matchItem(item("Agentforce 3 is here"), pack, "terms")).toEqual({
      passes: true,
      axes: ["ia-agents"],
      terms: ["Agentforce"],
    });
  });

  it("ignores case and accents", () => {
    expect(matchItem(item("RESULTATS trimestriels de salesforce"), pack, "terms")).toEqual({
      passes: true,
      axes: ["marche"],
      terms: ["Salesforce"],
    });
  });

  it("looks at the excerpt and supports prefix terms", () => {
    expect(matchItem(item("New AI agents for sales teams", "by Salesforce"), pack, "terms")).toEqual({
      passes: true,
      axes: ["ia-agents"],
      terms: ["Salesforce"],
    });
  });

  it("rejects non-matching items in terms mode", () => {
    expect(matchItem(item("Stack overflow tips"), pack, "terms")).toEqual({ passes: false, axes: [], terms: [] });
  });

  it("always passes in all mode", () => {
    expect(matchItem(item("Stack overflow tips"), pack, "all")).toEqual({ passes: true, axes: [], terms: [] });
  });

  it("matches whole words only", () => {
    expect(matchItem(item("Flow is great"), pack, "terms").axes).toEqual(["plateforme"]);
    expect(matchItem(item("overflow"), pack, "terms").axes).toEqual([]);
  });

  it("matches multi-word terms as an exact phrase", () => {
    const p = makePack({ terms: ["Data Cloud"], axes: [] });
    expect(matchItem(item("the new Data Cloud release"), p, "terms").passes).toBe(true);
    expect(matchItem(item("datacloud"), p, "terms").passes).toBe(false);
  });

  it("tolerates whitespace variants inside multi-word terms", () => {
    const p = makePack({ terms: ["Data Cloud"], axes: [] });
    expect(matchItem(item("the new data  cloud release"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Data Cloud"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Data Cloud"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Data\nCloud"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Data\t Cloud"), p, "terms").passes).toBe(true);
    expect(matchItem(item("datacloud"), p, "terms").passes).toBe(false);
    const spaced = makePack({ terms: ["Data   Cloud"], axes: [] });
    expect(matchItem(item("Data Cloud"), spaced, "terms").passes).toBe(true);
  });

  it("escapes regex metacharacters in terms", () => {
    const p = makePack({ terms: ["C++"], axes: [] });
    expect(matchItem(item("learning C++ today"), p, "terms").passes).toBe(true);
    expect(matchItem(item("learning C today"), p, "terms").passes).toBe(false);
  });

  it("handles apostrophes in terms", () => {
    const p = makePack({ terms: ["Spring '27"], axes: [] });
    expect(matchItem(item("Spring '27 release notes"), p, "terms").passes).toBe(true);
  });

  it("requires a word start for prefix terms", () => {
    expect(matchItem(item("chai agents"), pack, "terms").passes).toBe(false);
    expect(matchItem(item("AI agentic workflows"), pack, "terms").axes).toEqual(["ia-agents"]);
  });

  it("treats a star that is not trailing as a literal", () => {
    const p = makePack({ terms: ["a*b"], axes: [] });
    expect(matchItem(item("a*b rocks"), p, "terms").passes).toBe(true);
    expect(matchItem(item("aXb rocks"), p, "terms").passes).toBe(false);
  });

  it("matches accented keywords against accented and unaccented text", () => {
    expect(matchItem(item("Resultats"), pack, "terms").axes).toEqual(["marche"]);
    expect(matchItem(item("RÉSULTATS"), pack, "terms").axes).toEqual(["marche"]);
  });

  it("respects word boundaries around accented letters", () => {
    const p = makePack({ terms: ["tion"], axes: [] });
    expect(matchItem(item("opération"), p, "terms").passes).toBe(false);
  });

  it("never matches empty or blank terms", () => {
    const p = makePack({ terms: ["", "   ", "*"], axes: [] });
    expect(matchItem(item("anything at all"), p, "terms").passes).toBe(false);
  });

  it("returns axes in pack order, once each", () => {
    expect(matchItem(item("Flow and earnings and Agentforce and AI agents"), pack, "terms")).toEqual({
      passes: true,
      axes: ["ia-agents", "marche", "plateforme"],
      terms: ["Agentforce"],
    });
  });

  it("treats typographic apostrophes like the straight one, in terms and in text", () => {
    const p = makePack({ terms: ["version d'api", "spring '2*", "l’api"], axes: [] });
    expect(matchItem(item("Nouvelle version d’API disponible"), p, "terms").passes).toBe(true);
    expect(matchItem(item("What is new in Spring ’26"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Spring '26 Release Notes"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Spring ‘26 and `26"), p, "terms").passes).toBe(true);
    expect(matchItem(item("Tout sur l'API"), p, "terms").passes).toBe(true);
    expect(matchItem(item("spring cleaning 2026"), p, "terms").passes).toBe(false);
  });
});

describe("matchItem with hyphens", () => {
  const passes = (term: string, title: string, excerpt = "") =>
    matchItem(item(title, excerpt), makePack({ terms: [term], axes: [] }), "terms").passes;

  it("matches a hyphen and a space with each other, in terms and in text", () => {
    for (const term of ["record-triggered flow", "record triggered flow", "Record-Triggered-Flow"]) {
      expect(passes(term, "Build a record-triggered flow")).toBe(true);
      expect(passes(term, "Build a record triggered flow")).toBe(true);
      expect(passes(term, "Build a Record-Triggered-Flow")).toBe(true);
      expect(passes(term, "Build a recordtriggered flow")).toBe(false);
    }
  });

  it("does the same for axis keywords", () => {
    const p = makePack();
    p.axes[2].keywords = { fr: ["éco-conception"], en: ["end of life"] };
    expect(matchItem(item("L’éco conception du web"), p, "all").axes).toEqual(["plateforme"]);
    expect(matchItem(item("An end-of-life notice"), p, "all").axes).toEqual(["plateforme"]);
  });

  it("does the same for the excluded terms of the pack and of the source", () => {
    const p = makePack({ exclude: ["stock market"] });
    expect(matchItem(item("Salesforce stock-market news"), p, "terms").passes).toBe(false);
    expect(matchItem(item("Salesforce pre release"), p, "all", ["pre-release"]).passes).toBe(false);
    expect(matchItem(item("Salesforce pre-release"), p, "all", ["pre release"]).passes).toBe(false);
    expect(matchItem(item("Salesforce release"), p, "all", ["pre-release"]).passes).toBe(true);
  });

  it("reads the typographic hyphens and the en dash like the hyphen", () => {
    for (const dash of ["\u2010", "\u2011", "\u2013"]) {
      expect(passes("record triggered", `A record${dash}triggered flow`)).toBe(true);
      expect(passes("record-triggered", `A record${dash}triggered flow`)).toBe(true);
      expect(passes(`record${dash}triggered`, "A record triggered flow")).toBe(true);
      expect(passes(`record${dash}triggered`, "A record-triggered flow")).toBe(true);
    }
  });

  it("keeps a dash used as punctuation as a break between the words", () => {
    expect(passes("Salesforce Flow", "Salesforce - Flow news")).toBe(false);
    expect(passes("Salesforce Flow", "Salesforce \u2013 Flow news")).toBe(false);
    expect(passes("Salesforce Flow", "Salesforce \u2014 Flow news")).toBe(false);
    expect(passes("Salesforce Flow", "Salesforce\u2014Flow news")).toBe(false);
    expect(passes("Salesforce Flow", "Salesforce--Flow news")).toBe(false);
    expect(passes("Salesforce-Flow", "Salesforce - Flow news")).toBe(false);
  });

  it("keeps the word boundaries around a hyphen", () => {
    expect(passes("ux", "A UX-first team")).toBe(true);
    expect(passes("e-mail", "Send an e mail")).toBe(true);
    expect(passes("e-mail", "Send an e-mail")).toBe(true);
    expect(passes("e-mail", "Send an email")).toBe(false);
    expect(passes("e-mail", "Some e-mails")).toBe(false);
    expect(passes("e-mail", "The mail")).toBe(false);
  });

  it("supports prefix terms, also with the star right after a hyphen", () => {
    expect(passes("record-trigger*", "A record triggered flow")).toBe(true);
    expect(passes("record trigger*", "A record-triggered flow")).toBe(true);
    expect(passes("ai-*", "An AI-powered tool")).toBe(true);
    expect(passes("ai-*", "An AI powered tool")).toBe(true);
    expect(passes("ai-*", "The aim of a tool")).toBe(false);
  });

  it("keeps the other symbols of a term literal", () => {
    expect(passes("C++", "A C++-based tool")).toBe(true);
    expect(passes("C++ based", "A C++-based tool")).toBe(true);
    expect(passes("C++-based", "A C++ based tool")).toBe(true);
    expect(passes("C++", "A C-based tool")).toBe(false);
    expect(passes("--json", "Run it with --json")).toBe(true);
    expect(passes("--json", "Run it with json")).toBe(false);
  });
});

describe("matchItem with exclusions", () => {
  const excluding = (exclude: string[], overrides: Partial<PackConfig> = {}) => makePack({ exclude, ...overrides });

  it("rejects an entry that holds an excluded term, even when a pack term matches", () => {
    const p = excluding(["shares"]);
    expect(matchItem(item("Salesforce shares fall"), p, "terms").passes).toBe(false);
    expect(matchItem(item("Salesforce ships a release"), p, "terms").passes).toBe(true);
  });

  it("looks for an excluded term in the excerpt too", () => {
    expect(matchItem(item("Salesforce news", "What the shares did"), excluding(["shares"]), "terms").passes).toBe(false);
  });

  it("rejects an entry in all mode", () => {
    const p = excluding(["nightly"]);
    expect(matchItem(item("CLI nightly build"), p, "all").passes).toBe(false);
    expect(matchItem(item("CLI stable build"), p, "all").passes).toBe(true);
  });

  it("applies the exclusions of the pack and of the source together", () => {
    const p = excluding(["shares"]);
    expect(matchItem(item("Salesforce shares fall"), p, "all", ["nightly"]).passes).toBe(false);
    expect(matchItem(item("Salesforce nightly build"), p, "all", ["nightly"]).passes).toBe(false);
    expect(matchItem(item("Salesforce stable build"), p, "all", ["nightly"]).passes).toBe(true);
  });

  it("applies the exclusions of the source when the pack has none", () => {
    expect(matchItem(item("Salesforce nightly build"), pack, "terms", ["nightly"]).passes).toBe(false);
    expect(matchItem(item("Salesforce nightly build"), pack, "terms").passes).toBe(true);
  });

  it("lets the exclusion win when the same term is in both lists", () => {
    const p = excluding(["Agentforce"]);
    expect(matchItem(item("Agentforce 3 is here"), p, "terms").passes).toBe(false);
    expect(matchItem(item("Agentforce 3 is here"), pack, "terms", ["agentforce"]).passes).toBe(false);
    expect(matchItem(item("Salesforce 3 is here"), p, "terms").passes).toBe(true);
  });

  it("matches whole words only, unless the term ends with a star", () => {
    expect(matchItem(item("Salesforce shareholders"), excluding(["share"]), "terms").passes).toBe(true);
    expect(matchItem(item("Salesforce shareholders"), excluding(["share*"]), "terms").passes).toBe(false);
    expect(matchItem(item("Salesforce timeshare"), excluding(["share*"]), "terms").passes).toBe(true);
  });

  it("ignores case, accents, apostrophe forms and the length of spaces", () => {
    expect(matchItem(item("Salesforce : COTEES EN BOURSE"), excluding(["cotées en bourse"]), "terms").passes).toBe(false);
    expect(matchItem(item("Salesforce : l’Action  Cotée"), excluding(["l'action cotee"]), "terms").passes).toBe(false);
  });

  it("excludes nothing with an empty list", () => {
    expect(matchItem(item("Salesforce shares fall"), excluding([]), "terms", []).passes).toBe(true);
    expect(matchItem(item("Anything"), excluding([]), "all", []).passes).toBe(true);
  });

  it("still labels the axes of an excluded entry", () => {
    expect(matchItem(item("Agentforce earnings"), excluding(["earnings"]), "terms")).toEqual({
      passes: false,
      axes: ["ia-agents", "marche"],
      terms: ["Agentforce"],
    });
  });
});

describe("the terms found", () => {
  const found = (terms: string[], title: string, excerpt = "", mode: "terms" | "all" = "terms", exclude: string[] = []) =>
    matchItem(item(title, excerpt), makePack({ terms, axes: [], exclude }), mode);

  it("are all those of the title and the excerpt, as the pack writes them and in its order", () => {
    expect(found(["Salesforce", "Data 360", "agent*", "MuleSoft"], "AGENTS on data 360", "by salesforce").terms).toEqual([
      "Salesforce",
      "Data 360",
      "agent*",
    ]);
  });

  it("list once a term the pack writes in several ways, under the first", () => {
    const terms = ["record-triggered flow", "Record triggered flow", "Résumé", "resume"];
    expect(found(terms, "A record triggered flow and a resume").terms).toEqual(["record-triggered flow", "Résumé"]);
  });

  it("are given in all mode and for an excluded item too", () => {
    expect(found(["lwc"], "LWC news", "", "all")).toMatchObject({ passes: true, terms: ["lwc"] });
    expect(found(["lwc"], "Gardening", "", "all")).toMatchObject({ passes: true, terms: [] });
    expect(found(["lwc"], "LWC shares", "", "terms", ["shares"])).toMatchObject({ passes: false, terms: ["lwc"] });
  });
});
