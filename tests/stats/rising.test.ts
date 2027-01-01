import { describe, expect, it } from "vitest";
import { packVocabulary, RISING_LIMIT, RISING_MIN_COUNT, RISING_WEEKS, risingTerms } from "@/stats/rising";
import { makePack } from "../helpers/packs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
const TODAY = "2026-12-15";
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

  it("takes a term written with a hyphen and with a space once, as first written", () => {
    const pack = makePack("demo", [], ["design-to-code", "ai *"]).config;
    pack.axes[0].keywords = { fr: ["Design to code", "design\u2011to\u2011code"], en: ["ai*", "ai-*"] };

    expect(packVocabulary(pack)).toEqual(["design-to-code", "ai *", "ai-*"]);
  });
});

type Titles = Parameters<typeof risingTerms>[0];

/** The terms with the two counts they are compared on. */
function compared(rows: Titles, vocabulary: string[]) {
  const terms = risingTerms(rows, vocabulary, { today: TODAY, firstDay: "2026-01-01" });
  return terms.map(({ term, current, previous }) => ({ term, current, previous }));
}

describe("risingTerms", () => {
  it("keeps 5 terms seen at least 3 times this week", () => {
    expect(RISING_LIMIT).toBe(5);
    expect(RISING_MIN_COUNT).toBe(3);
  });

  it("finds a term new this week", () => {
    const rows = [...titles(4, "Agentforce news", 1), ...titles(4, "Other topic", 9)];

    expect(compared(rows, ["Agentforce"])).toEqual([{ term: "Agentforce", current: 4, previous: 0 }]);
  });

  it("leaves out a term seen fewer than 3 times this week", () => {
    const rows = [...titles(2, "Agentforce news", 1), ...titles(5, "Other topic", 1)];

    expect(compared(rows, ["Agentforce"])).toEqual([]);
  });

  it("compares shares, so a term in every title does not rise when the volume doubles", () => {
    const rows = [...titles(10, "Salesforce today", 2), ...titles(5, "Salesforce today", 10)];

    expect(compared(rows, ["Salesforce"])).toEqual([]);
  });

  it("matches a prefix term and shows it with an ellipsis instead of its star, so a cut word reads as cut", () => {
    const rows = [...titles(3, "Two agents ship", 1), ...titles(3, "Spring '27 is out", 1), ...titles(3, "Nothing", 8)];

    expect(compared(rows, ["agent*", "spring '2*"])).toEqual([
      { term: "agent…", current: 3, previous: 0 },
      { term: "spring '2…", current: 3, previous: 0 },
    ]);
  });

  it("ignores accents and case", () => {
    const rows = titles(3, "Les DONNEES du mois", 1);

    expect(compared(rows, ["données"])).toEqual([{ term: "données", current: 3, previous: 0 }]);
  });

  it("counts the titles that write a term with a hyphen and those that write it with a space", () => {
    const rows = [...titles(2, "A record-triggered flow", 1), ...titles(1, "A record triggered flow", 1)];

    expect(compared(rows, ["record-triggered flow"])).toEqual([
      { term: "record-triggered flow", current: 3, previous: 0 },
    ]);
  });

  it("only counts the last two weeks, and a title collected right now belongs to this week", () => {
    const rows = [...titles(3, "Flow builder", 0), ...titles(9, "Flow builder", 20)];

    expect(compared(rows, ["flow"])).toEqual([{ term: "flow", current: 3, previous: 0 }]);
  });

  it("compares whole days in Paris: the 7 days that end today with the 7 before", () => {
    const at = (iso: string) => Array.from({ length: 3 }, () => ({ title: "Flow builder", collectedAt: new Date(iso) }));
    // Midnight in Paris is 23:00 UTC in winter: 9 December is the first day of this week, 2 December of the one before.
    const first = at("2026-12-08T23:00:00Z");
    const before = at("2026-12-08T22:59:59Z");
    const oldest = at("2026-12-01T23:00:00Z");
    const tooOld = at("2026-12-01T22:59:59Z");

    expect(compared(first, ["flow"])).toEqual([{ term: "flow", current: 3, previous: 0 }]);
    expect(compared([...first, ...tooOld], ["flow"])).toEqual([{ term: "flow", current: 3, previous: 0 }]);
    const other = at("2026-12-10T12:00:00Z").map((row) => ({ ...row, title: "Other" }));
    const quiet = at("2026-12-03T12:00:00Z").map((row) => ({ ...row, title: "Other" }));
    // Without the 3 of the week before, the share would rise from 0 to a half.
    expect(compared([...first, ...other, ...before, ...quiet, ...oldest], ["flow"])).toEqual([]);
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

    expect(compared(rows, vocabulary).map((entry) => entry.term)).toEqual([
      "alpha",
      "bravo",
      "charlie",
      "delta",
      "echo",
    ]);
  });

  it("gives nothing without titles", () => {
    expect(compared([], ["Agentforce"])).toEqual([]);
  });
});

describe("the weeks of a rising term", () => {
  const weeksOf = (rows: Titles, firstDay = "2026-01-01") => risingTerms(rows, ["flow"], { today: TODAY, firstDay })[0].weeks;
  const counts = (rows: Titles, firstDay?: string) => weeksOf(rows, firstDay).map((week) => week.count);

  it("are the 8 periods of 7 days that end today, the oldest first", () => {
    expect(RISING_WEEKS).toBe(8);
    const weeks = weeksOf(titles(3, "Flow builder", 0));

    expect(weeks).toHaveLength(8);
    expect(weeks[0]).toEqual({ from: "2026-10-21", to: "2026-10-27", count: 0 });
    expect(weeks[6]).toEqual({ from: "2026-12-02", to: "2026-12-08", count: 0 });
    expect(weeks[7]).toEqual({ from: "2026-12-09", to: "2026-12-15", count: 3 });
  });

  it("end with the two counts the term is compared on", () => {
    const rows = [...titles(6, "Flow builder", 2), ...titles(1, "Flow builder", 8), ...titles(4, "Other", 9), ...titles(2, "Flow", 15)];
    const [flow] = risingTerms(rows, ["flow"], { today: TODAY, firstDay: "2026-01-01" });

    expect(flow).toMatchObject({ current: 6, previous: 1 });
    expect(flow.weeks.map((week) => week.count)).toEqual([0, 0, 0, 0, 0, 2, 1, 6]);
  });

  it("match the older titles as those of this week, and leave out what is older than 8 weeks", () => {
    const rows = [
      ...titles(3, "Flow builder", 0),
      ...titles(1, "A FLOW-driven page", 55),
      ...titles(1, "An overflow", 55),
      ...titles(5, "Flow builder", 56),
    ];

    expect(counts(rows)).toEqual([1, 0, 0, 0, 0, 0, 0, 3]);
  });

  it("change at midnight in Paris, the clocks having changed in between", () => {
    const at = (iso: string) => ({ title: "Flow", collectedAt: new Date(iso) });
    // Paris was two hours ahead of UTC until 25 October, and is one hour ahead since.
    const rows = [...titles(3, "Flow", 0), at("2026-10-20T21:59:59Z"), at("2026-10-20T22:00:00Z"), at("2026-10-27T22:59:59Z"), at("2026-10-27T23:00:00Z")];

    expect(counts(rows)).toEqual([2, 1, 0, 0, 0, 0, 0, 3]);
  });

  it("have no count before the collection, which is not a count of 0", () => {
    const rows = [...titles(3, "Flow", 0), ...titles(1, "Flow", 20)];

    // The first item came on 20 November, in the middle of the week of the 18th.
    expect(counts(rows, "2026-11-20")).toEqual([null, null, null, null, null, 1, 0, 3]);
  });

  it("have no count for the week that holds the first day, when the sources gave all they had", () => {
    const rows = [...titles(3, "Flow", 0), ...titles(9, "Flow", 27)];

    expect(counts(rows, "2026-11-18")).toEqual([null, null, null, null, null, 0, 0, 3]);
    expect(counts(rows, "2026-11-17")).toEqual([null, null, null, null, 9, 0, 0, 3]);
  });

  it("keep the count of the week before, which is written beside, even when the collection began with it", () => {
    const rows = [...titles(6, "Flow", 0), ...titles(1, "Flow", 13), ...titles(4, "Other", 13)];

    expect(counts(rows, "2026-12-02")).toEqual([null, null, null, null, null, null, 1, 6]);
  });
});
