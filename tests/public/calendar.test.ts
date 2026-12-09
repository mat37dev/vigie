import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeyDateList } from "@/components/key-date-list";
import type { KeyDate, PackConfig } from "@/packs/schema";
import { dayStatus, formatKeyDate, packCalendarIcs, splitKeyDates, todayIn } from "@/public/calendar";
import { publicCalendarFeedPath, publicCalendarPath } from "@/public/params";
import { makePack } from "../helpers/packs";

const label = (en: string): KeyDate["label"] => ({ fr: `${en} (fr)`, en });

const DATES: KeyDate[] = [
  { id: "summit", start: "2026-12-08", end: "2026-12-10", label: label("Summit") },
  { id: "release", date: "2027-02-10", label: label("Spring release") },
  { id: "old-release", date: "2026-10-01", label: label("Winter release") },
  { id: "today", date: "2026-12-09", label: label("Today's webinar") },
  { id: "eol", date: "2026-11-30", label: label("End of support") },
  { id: "a-tie", date: "2027-02-10", label: label("Same day") },
];

describe("todayIn", () => {
  it("gives the day in Paris, not in UTC", () => {
    // Sunday 23:30 UTC is already Monday 00:30 in Paris in winter.
    expect(todayIn(new Date("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
    // Saturday 22:30 UTC is Sunday 00:30 in Paris in summer (UTC+2).
    expect(todayIn(new Date("2026-07-04T22:30:00Z"))).toBe("2026-07-05");
    expect(todayIn(new Date("2026-12-06T22:59:00Z"))).toBe("2026-12-06");
  });
});

describe("splitKeyDates", () => {
  const today = "2026-12-09";

  it("lists the dates not over yet, the soonest first, and the past ones, the latest first", () => {
    const { upcoming, past } = splitKeyDates(DATES, today);

    expect(upcoming.map((entry) => entry.id)).toEqual(["summit", "today", "a-tie", "release"]);
    expect(past.map((entry) => entry.id)).toEqual(["eol", "old-release"]);
  });

  it("keeps a date ending today among the upcoming ones and moves it the next day", () => {
    expect(splitKeyDates(DATES, "2026-12-10").upcoming.map((entry) => entry.id)).toContain("summit");
    expect(splitKeyDates(DATES, "2026-12-11").past.map((entry) => entry.id)[0]).toBe("summit");
  });

  it("resolves the first and last day of both forms", () => {
    const { upcoming } = splitKeyDates(DATES, today);

    expect(upcoming[0]).toMatchObject({ start: "2026-12-08", end: "2026-12-10" });
    expect(upcoming[1]).toMatchObject({ start: "2026-12-09", end: "2026-12-09" });
  });

  it("splits an empty list into two empty ones", () => {
    expect(splitKeyDates([], today)).toEqual({ upcoming: [], past: [] });
  });
});

describe("dayStatus", () => {
  it("tells a one-day date of today from a range under way", () => {
    expect(dayStatus({ start: "2026-12-09", end: "2026-12-09" }, "2026-12-09")).toBe("today");
    expect(dayStatus({ start: "2026-12-08", end: "2026-12-10" }, "2026-12-08")).toBe("ongoing");
    expect(dayStatus({ start: "2026-12-08", end: "2026-12-10" }, "2026-12-10")).toBe("ongoing");
    expect(dayStatus({ start: "2026-12-08", end: "2026-12-10" }, "2026-12-11")).toBeNull();
    expect(dayStatus({ start: "2026-12-10", end: "2026-12-10" }, "2026-12-09")).toBeNull();
  });
});

describe("formatKeyDate", () => {
  it("formats one day in each locale, whatever the server's time zone", () => {
    expect(formatKeyDate({ start: "2027-01-01", end: "2027-01-01" }, "en")).toBe("Jan 1, 2027");
    expect(formatKeyDate({ start: "2027-01-01", end: "2027-01-01" }, "fr")).toBe("1 janv. 2027");
  });

  it("formats several days as one range", () => {
    // Intl puts thin spaces around the dash in English; they are read as plain spaces here.
    expect(formatKeyDate({ start: "2027-06-02", end: "2027-06-04" }, "en").replace(/\s/g, " ")).toBe("Jun 2 – 4, 2027");
    expect(formatKeyDate({ start: "2027-06-02", end: "2027-06-04" }, "fr")).toBe("2–4 juin 2027");
  });
});

describe("packCalendarIcs", () => {
  const pack = makePack("salesforce", []);
  const config: PackConfig = {
    ...pack.config,
    dates: [
      { id: "summit", start: "2026-12-08", end: "2026-12-10", label: { fr: "Sommet", en: "Summit" }, axis: "components" },
      { id: "release", date: "2027-02-10", label: { fr: "Sortie", en: "Release" }, link: "https://example.org/notes?a=1,2" },
    ],
  };
  const feed = (locale: string) =>
    packCalendarIcs({
      pack: { id: "salesforce", config },
      locale,
      origin: "https://vigie.example.org",
      name: "Salesforce: key dates · Vigie",
      stamp: new Date("2026-12-09T10:00:00Z"),
    });

  it("writes the labels and the axis in the locale, and links to the page when the date has no link", () => {
    const en = feed("en");

    expect(en).toContain("SUMMARY:Summit\r\n");
    expect(en).toContain("CATEGORIES:Components\r\n");
    expect(en).toContain(`URL:https://vigie.example.org${publicCalendarPath("en", "salesforce")}\r\n`);
    expect(en).toContain("URL:https://example.org/notes?a=1,2\r\n");
    expect(feed("fr")).toContain("SUMMARY:Sommet\r\n");
    expect(feed("fr")).toContain("CATEGORIES:Composants\r\n");
  });

  it("gives each date the same id in every locale and at every request", () => {
    const uids = (text: string) => text.match(/^UID:.*$/gm);

    expect(uids(feed("en"))).toEqual(["UID:salesforce-summit@vigie.example.org", "UID:salesforce-release@vigie.example.org"]);
    expect(uids(feed("fr"))).toEqual(uids(feed("en")));
  });

  it("leaves the port out of the ids", () => {
    const text = packCalendarIcs({
      pack: { id: "salesforce", config },
      locale: "en",
      origin: "http://localhost:3000",
      name: "Salesforce",
      stamp: new Date(),
    });

    expect(text).toContain("UID:salesforce-summit@localhost\r\n");
  });

  it("lists the events the earliest first", () => {
    const starts = feed("en").match(/^DTSTART;VALUE=DATE:\d+/gm);

    expect(starts).toEqual(["DTSTART;VALUE=DATE:20261208", "DTSTART;VALUE=DATE:20270210"]);
  });

  it("is an empty calendar for a pack without dates", () => {
    const text = packCalendarIcs({
      pack: { id: "salesforce", config: pack.config },
      locale: "en",
      origin: "https://vigie.example.org",
      name: "Salesforce",
      stamp: new Date(),
    });

    expect(text).toContain("BEGIN:VCALENDAR\r\n");
    expect(text).not.toContain("BEGIN:VEVENT");
  });

  it("is served from a path ending in .ics, which the proxy leaves alone", () => {
    expect(publicCalendarFeedPath("fr", "salesforce")).toBe("/fr/packs/salesforce/calendar.ics");
  });
});

describe("KeyDateList", () => {
  it("shows the day, the label, the status, the axis link and the outside link", () => {
    const html = renderToStaticMarkup(
      createElement(KeyDateList, {
        entries: [
          {
            id: "summit",
            start: "2026-12-08",
            dateLabel: "Dec 8 – 10, 2026",
            label: "Summit <b>",
            status: "Ongoing",
            axis: { name: "Platform", href: "/en/packs/salesforce?axis=platform", label: "Axis: Platform" },
            link: { href: "https://example.org/summit", text: "Learn more", label: "Learn more: Summit" },
          },
          { id: "release", start: "2027-02-10", dateLabel: "Feb 10, 2027", label: "Release" },
        ],
      }),
    );

    expect(html).toContain('<time dateTime="2026-12-08">Dec 8 – 10, 2026</time>');
    expect(html).toContain("Summit &lt;b&gt;");
    expect(html).toContain('data-status="true"');
    expect(html).toContain('href="/en/packs/salesforce?axis=platform"');
    expect(html).toContain('aria-label="Axis: Platform"');
    expect(html).toContain('href="https://example.org/summit"');
    // A date without axis or link shows neither.
    expect(html.split('data-key-date="release"')[1]).not.toContain("data-axis");
  });
});
