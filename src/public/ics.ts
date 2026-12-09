/*
 * The iCalendar feed of a pack's key dates (RFC 5545). Every date is an all-day event: a key date is a day in
 * the watch, not a time, so it shows on that day in every time zone.
 */

/** The longest line allowed, in octets, without the line break (RFC 5545, 3.1). */
const MAX_LINE_OCTETS = 75;

export type IcsEvent = {
  /** The key date's id, unique in its pack. */
  id: string;
  /** First day, included, `YYYY-MM-DD`. */
  start: string;
  /** Last day, included, `YYYY-MM-DD`. */
  end: string;
  summary: string;
  /** An absolute http(s) address. */
  url: string;
  /** The name of the axis, when the date has one. */
  category?: string;
};

export type IcsCalendar = {
  packId: string;
  /** The host name the site is served from, without a port, which makes the event ids unique across sites. */
  host: string;
  /** The calendar's name, as calendar apps show it. */
  name: string;
  /** When the feed is generated. */
  stamp: Date;
  events: IcsEvent[];
};

/** A TEXT value with its backslashes, semicolons, commas and line breaks escaped (RFC 5545, 3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * A content line folded so that no line is longer than 75 octets: the rest goes on the next lines, each
 * starting with a space (RFC 5545, 3.1). A line is cut between characters, never inside one, so a multi-octet
 * UTF-8 character stays whole.
 */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let current = "";
  let octets = 0;
  // The first line holds 75 octets; the next ones 74, after their leading space.
  let limit = MAX_LINE_OCTETS;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (octets + size > limit) {
      lines.push(current);
      current = "";
      octets = 0;
      limit = MAX_LINE_OCTETS - 1;
    }
    current += character;
    octets += size;
  }
  lines.push(current);
  return lines.join("\r\n ");
}

/** `YYYY-MM-DD` as an iCalendar DATE, `YYYYMMDD`. */
function icsDate(day: string): string {
  return day.replace(/-/g, "");
}

/** The day after a `YYYY-MM-DD` day: the end of an all-day event is exclusive. */
export function nextDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

/** A date and time in UTC, `YYYYMMDDTHHMMSSZ`. */
function icsDateTime(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * The id of an event: the pack and the date's id, at the site's host. It depends on nothing else, so the
 * calendar apps that subscribed update the event when its day or label changes instead of adding another.
 */
export function eventUid(packId: string, dateId: string, host: string): string {
  return `${packId}-${dateId}@${host}`;
}

/** The whole feed, its lines ended by CRLF as the format requires. */
export function buildIcs(calendar: IcsCalendar): string {
  const stamp = icsDateTime(calendar.stamp);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Vigie//Key dates//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `NAME:${escapeText(calendar.name)}`,
    // The name most calendar apps read, before RFC 7986 gave NAME.
    `X-WR-CALNAME:${escapeText(calendar.name)}`,
    ...calendar.events.flatMap((event) => [
      "BEGIN:VEVENT",
      `UID:${eventUid(calendar.packId, event.id, calendar.host)}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(event.start)}`,
      `DTEND;VALUE=DATE:${icsDate(nextDay(event.end))}`,
      `SUMMARY:${escapeText(event.summary)}`,
      // A URI is not TEXT: it is written as it is, commas and semicolons included.
      `URL:${event.url}`,
      ...(event.category ? [`CATEGORIES:${escapeText(event.category)}`] : []),
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
