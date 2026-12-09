import { describe, expect, it } from "vitest";
import { buildIcs, escapeText, eventUid, foldLine, nextDay, type IcsCalendar } from "@/public/ics";

const octets = (text: string) => new TextEncoder().encode(text).length;

/** Undoes the folding of RFC 5545: a line break followed by a space joins two lines. */
const unfold = (text: string) => text.replace(/\r\n /g, "");

const calendar: IcsCalendar = {
  packId: "salesforce",
  host: "vigie.example.org",
  name: "Salesforce: key dates · Vigie",
  stamp: new Date("2026-12-09T10:11:12.345Z"),
  events: [
    { id: "summit", start: "2026-12-30", end: "2027-01-01", summary: "Summit", url: "https://example.org/summit", category: "Platform" },
    { id: "release", start: "2027-02-10", end: "2027-02-10", summary: "Release; notes, and more\\", url: "https://example.org/r" },
  ],
};

describe("escapeText", () => {
  it("escapes backslashes, semicolons, commas and line breaks", () => {
    expect(escapeText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
  });

  it("leaves colons and quotes as they are", () => {
    expect(escapeText('Spring \'27: "release"')).toBe('Spring \'27: "release"');
  });
});

describe("foldLine", () => {
  it("leaves a line of 75 octets whole", () => {
    const line = `SUMMARY:${"a".repeat(67)}`;

    expect(octets(line)).toBe(75);
    expect(foldLine(line)).toBe(line);
  });

  it("folds a longer line into lines of at most 75 octets, each next one starting with a space", () => {
    const line = `SUMMARY:${"a".repeat(200)}`;
    const folded = foldLine(line);
    const lines = folded.split("\r\n");

    expect(lines.length).toBe(3);
    for (const part of lines) {
      expect(octets(part)).toBeLessThanOrEqual(75);
    }
    expect(octets(lines[0])).toBe(75);
    expect(lines.slice(1).every((part) => part.startsWith(" "))).toBe(true);
    expect(unfold(folded)).toBe(line);
  });

  it("never cuts a multi-octet character in two", () => {
    // "é" takes two octets and "€" three: a cut by octet count alone would split them.
    const line = `SUMMARY:${"é€".repeat(40)}`;
    const folded = foldLine(line);

    for (const part of folded.split("\r\n")) {
      expect(octets(part)).toBeLessThanOrEqual(75);
      expect(part).not.toContain("�");
    }
    expect(unfold(folded)).toBe(line);
  });
});

describe("nextDay", () => {
  it("crosses the end of a month, of a year and of February", () => {
    expect(nextDay("2027-01-31")).toBe("2027-02-01");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
    expect(nextDay("2027-02-28")).toBe("2027-03-01");
    // The day the clocks change in France has 23 hours; the day after is still the next one.
    expect(nextDay("2027-03-28")).toBe("2027-03-29");
  });
});

describe("eventUid", () => {
  it("is the pack, the date id and the host", () => {
    expect(eventUid("salesforce", "summit", "vigie.example.org")).toBe("salesforce-summit@vigie.example.org");
  });
});

describe("buildIcs", () => {
  const text = buildIcs(calendar);

  it("ends every line with CRLF and wraps the events in a calendar", () => {
    expect(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:")).toBe(true);
    expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });

  it("writes all-day events with an exclusive end, the day after the last one", () => {
    expect(text).toContain("DTSTART;VALUE=DATE:20261230\r\nDTEND;VALUE=DATE:20270102\r\n");
    expect(text).toContain("DTSTART;VALUE=DATE:20270210\r\nDTEND;VALUE=DATE:20270211\r\n");
  });

  it("gives each event a stable id, a stamp in UTC, its summary escaped, its address and its axis", () => {
    expect(text).toContain("UID:salesforce-summit@vigie.example.org\r\n");
    expect(text).toContain("DTSTAMP:20261209T101112Z\r\n");
    expect(text).toContain("SUMMARY:Release\\; notes\\, and more\\\\\r\n");
    expect(text).toContain("URL:https://example.org/summit\r\n");
    expect(text).toContain("CATEGORIES:Platform\r\n");
    expect(text.split("BEGIN:VEVENT")[2]).not.toContain("CATEGORIES");
  });

  it("gives the same text for the same dates, whatever the stamp, except the stamp", () => {
    const later = buildIcs({ ...calendar, stamp: new Date("2027-01-01T00:00:00Z") });

    expect(later.replace(/DTSTAMP:.*\r\n/g, "")).toBe(text.replace(/DTSTAMP:.*\r\n/g, ""));
  });

  it("names the calendar, escaped", () => {
    expect(text).toContain("X-WR-CALNAME:Salesforce: key dates · Vigie\r\n");
  });

  it("folds a long summary and keeps every line within 75 octets", () => {
    const long = buildIcs({
      ...calendar,
      events: [{ ...calendar.events[0], summary: "Conférence européenne sur la performance web, ses métriques et ses outils, à Lyon" }],
    });

    for (const line of long.split("\r\n")) {
      expect(octets(line)).toBeLessThanOrEqual(75);
    }
    expect(unfold(long)).toContain(
      "SUMMARY:Conférence européenne sur la performance web\\, ses métriques et ses outils\\, à Lyon\r\n",
    );
  });
});
