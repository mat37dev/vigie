import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TeamWeek } from "@/components/team-week";
import type { MemberWeek } from "@/today/team";

const labels = { member: "Work", sorted: "Items sorted", sheets: "Sheets written", reviews: "Reviews done", articles: "Articles published" };
const alice: MemberWeek = { id: "a", name: "Alice Martin", sorted: 0, sheets: 0, reviews: 0, articles: 0 };
const bruno: MemberWeek = { id: "b", name: "Bruno <b>", sorted: 12, sheets: 3, reviews: 2, articles: 1 };

const render = (members: MemberWeek[]) => renderToStaticMarkup(createElement(TeamWeek, { caption: "The week", labels, members }));
/** The text of each cell, row by row. */
const cells = (markup: string) =>
  [...markup.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, row]) =>
    [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell.replace(/<\/?span[^>]*>/g, "")),
  );

describe("TeamWeek", () => {
  it("gives a column per member, in the order given, and a row per figure, zeros included", () => {
    expect(cells(render([alice, bruno]))).toEqual([
      ["Work", "Alice Martin", "Bruno &lt;b&gt;"],
      ["Items sorted", "0", "12"],
      ["Sheets written", "0", "3"],
      ["Reviews done", "0", "2"],
      ["Articles published", "0", "1"],
    ]);
  });

  it("names its rows and columns for a screen reader", () => {
    const markup = render([alice, bruno]);

    expect(markup).toMatch(/<caption[^>]*>The week<\/caption>/);
    expect(markup.match(/<th scope="col"/g)).toHaveLength(3);
    expect(markup.match(/<th scope="row"/g)).toHaveLength(4);
  });
});
