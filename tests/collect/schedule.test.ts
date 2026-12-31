import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { DEFAULT_COLLECT_TIMES, nextRunAt, parseTimes } from "@/collect/schedule";

const at = (iso: string) => new Date(iso);

describe("parseTimes", () => {
  it("reads HH:MM times as minutes after midnight, sorted and without duplicates", () => {
    expect(parseTimes(DEFAULT_COLLECT_TIMES)).toEqual([497, 857, 1217]);
    expect(parseTimes(" 23:59, 00:00 ,12:30,00:00,")).toEqual([0, 750, 1439]);
  });

  it.each(["", " , ", "5:17", "24:00", "12:60", "noon", "05:17,7"])("refuses %j", (value) => {
    expect(() => parseTimes(value)).toThrow(/COLLECT_TIMES/);
  });
});

describe("nextRunAt", () => {
  const times = parseTimes(DEFAULT_COLLECT_TIMES);

  it("picks the next time of the same day", () => {
    expect(nextRunAt(at("2026-12-09T00:00:00Z"), times)).toEqual(at("2026-12-09T08:17:00Z"));
    expect(nextRunAt(at("2026-12-09T08:17:30Z"), times)).toEqual(at("2026-12-09T14:17:00Z"));
    expect(nextRunAt(at("2026-12-09T20:16:59.999Z"), times)).toEqual(at("2026-12-09T20:17:00Z"));
  });

  it("never returns the current instant, so a run that ends at once is not repeated", () => {
    expect(nextRunAt(at("2026-12-09T14:17:00Z"), times)).toEqual(at("2026-12-09T20:17:00Z"));
  });

  it("goes to the first time of the next day, across months and years", () => {
    expect(nextRunAt(at("2026-12-09T20:17:00Z"), times)).toEqual(at("2026-12-10T08:17:00Z"));
    expect(nextRunAt(at("2026-12-31T23:00:00Z"), times)).toEqual(at("2027-01-01T08:17:00Z"));
    expect(nextRunAt(at("2026-02-28T20:00:00Z"), [0])).toEqual(at("2026-03-01T00:00:00Z"));
  });
});

/**
 * YouTube's feeds often answer HTTP 503 for a few hours, until about 08:00 UTC (issue #152): no collection may be
 * planned in that time. The start is the earliest hour reported, rounded down.
 */
describe("the planned collections avoid the recurring outage of the YouTube feeds", () => {
  const OUTAGE = { from: 3 * 60, to: 8 * 60 };
  const duringOutage = (minutes: number[]) => minutes.filter((minute) => minute >= OUTAGE.from && minute < OUTAGE.to);

  /** Minutes after midnight of a cron expression that lists plain minutes and hours. */
  function cronMinutes(cron: string): number[] {
    const [minute, hours] = cron.split(" ");
    return hours.split(",").map((hour) => Number(hour) * 60 + Number(minute));
  }

  it("in the workflow on GitHub", () => {
    const workflow = parse(readFileSync(".github/workflows/collect.yml", "utf8")) as {
      on: { schedule: { cron: string }[] };
    };
    const minutes = workflow.on.schedule.flatMap(({ cron }) => cronMinutes(cron));
    expect(minutes).toHaveLength(4);
    expect(duringOutage(minutes)).toEqual([]);
  });

  it("in the morning check of the host, which also comes after the first run of the day", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    const minutes = crons.filter(({ path }) => path === "/api/cron/collect").flatMap(({ schedule }) => cronMinutes(schedule));
    expect(minutes).toEqual([9 * 60]);
    expect(duringOutage(minutes)).toEqual([]);
  });

  it("in the self-hosted scheduler and its example settings", () => {
    const example = /^COLLECT_TIMES=(.*)$/m.exec(readFileSync("compose.env.example", "utf8"))?.[1];
    expect(example).toBe(DEFAULT_COLLECT_TIMES);
    expect(duringOutage(parseTimes(DEFAULT_COLLECT_TIMES))).toEqual([]);
  });
});
