import { describe, expect, it } from "vitest";
import { packVocabulary, RISING_LIMIT, RISING_MIN_COUNT, risingTerms } from "@/stats/rising";
import { makePack } from "../helpers/packs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

/** `count` titles collected `days` days ago. */
function titles(count: number, title: string, days: number) {
  return Array.from({ length: count }, () => ({ title, collectedAt: daysAgo(days) }));
}

describe("packVocabulary", () => {
  it("takes the pack terms and every axis keyword, once each whatever the accents or case", () => {
    const pack = makePack("demo", [], ["Agentforce", "Data Cloud"]).config;
    pack.axes[0].keywords = { fr: ["données", "agent*"], en: ["Agentforce", "Donnees", "flow"] };

    expect(packVocabulary(pack)).toEqual(["Agentforce", "Data Cloud", "données", "agent*", "flow"]);
  });
});

describe("risingTerms", () => {
  it("keeps 5 terms seen at least 3 times this week", () => {
    expect(RISING_LIMIT).toBe(5);
    expect(RISING_MIN_COUNT).toBe(3);
  });

  it("finds a term new this week", () => {
    const rows = [...titles(4, "Agentforce news", 1), ...titles(4, "Other topic", 9)];

    expect(risingTerms(rows, ["Agentforce"], NOW)).toEqual([{ term: "Agentforce", current: 4, previous: 0 }]);
  });

  it("leaves out a term seen fewer than 3 times this week", () => {
    const rows = [...titles(2, "Agentforce news", 1), ...titles(5, "Other topic", 1)];

    expect(risingTerms(rows, ["Agentforce"], NOW)).toEqual([]);
  });

  it("compares shares, so a term in every title does not rise when the volume doubles", () => {
    const rows = [...titles(10, "Salesforce today", 2), ...titles(5, "Salesforce today", 10)];

    expect(risingTerms(rows, ["Salesforce"], NOW)).toEqual([]);
  });

  it("matches a prefix term and shows it with an ellipsis instead of its star, so a cut word reads as cut", () => {
    const rows = [...titles(3, "Two agents ship", 1), ...titles(3, "Spring '27 is out", 1), ...titles(3, "Nothing", 8)];

    expect(risingTerms(rows, ["agent*", "spring '2*"], NOW)).toEqual([
      { term: "agent…", current: 3, previous: 0 },
      { term: "spring '2…", current: 3, previous: 0 },
    ]);
  });

  it("ignores accents and case", () => {
    const rows = titles(3, "Les DONNEES du mois", 1);

    expect(risingTerms(rows, ["données"], NOW)).toEqual([{ term: "données", current: 3, previous: 0 }]);
  });

  it("only counts the last two weeks, and a title collected right now belongs to this week", () => {
    const rows = [...titles(3, "Flow builder", 0), ...titles(9, "Flow builder", 20)];

    expect(risingTerms(rows, ["flow"], NOW)).toEqual([{ term: "flow", current: 3, previous: 0 }]);
  });

  it("ranks by rise of share, then by count, then by name, and keeps 5 at most", () => {
    const vocabulary = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"];
    const rows = [
      ...titles(6, "alpha", 1),
      ...titles(5, "bravo", 1),
      ...titles(4, "charlie", 1),
      ...titles(4, "delta", 1),
      ...titles(3, "echo", 1),
      ...titles(3, "foxtrot", 1),
      ...titles(1, "unrelated", 1),
    ];

    expect(risingTerms(rows, vocabulary, NOW).map((entry) => entry.term)).toEqual([
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ]);
  });

  it("gives nothing without titles", () => {
    expect(risingTerms([], ["Agentforce"], NOW)).toEqual([]);
  });
});
