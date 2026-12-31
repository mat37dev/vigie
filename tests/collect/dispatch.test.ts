import { describe, expect, it } from "vitest";
import { dispatchCollect, isAuthorizedCron, RETRIGGER_AFTER_HOURS, shouldTriggerCollect } from "@/collect/dispatch";

const HOUR = 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2026, 11, 15, 9, 0, 0));
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

describe("shouldTriggerCollect", () => {
  it("waits 12 hours", () => {
    expect(RETRIGGER_AFTER_HOURS).toBe(12);
  });

  it("triggers when no collection was ever recorded", () => {
    expect(shouldTriggerCollect(null, NOW)).toBe(true);
  });

  it("leaves a collection younger than 12 hours alone", () => {
    expect(shouldTriggerCollect(new Date(NOW.getTime() - 12 * HOUR + 60_000), NOW)).toBe(false);
  });

  it("triggers once the last collection is more than 12 hours old", () => {
    expect(shouldTriggerCollect(new Date(NOW.getTime() - 12 * HOUR - 60_000), NOW)).toBe(true);
    expect(shouldTriggerCollect(hoursAgo(30), NOW)).toBe(true);
  });

  it("fits the schedule: asks for a run when the morning one is missing, not when it took place", () => {
    const lastEvening = new Date(Date.UTC(2026, 11, 14, 20, 18, 0));
    const thisMorning = new Date(Date.UTC(2026, 11, 15, 8, 18, 0));
    // The host calls at any minute of the hour.
    for (const now of [NOW, new Date(NOW.getTime() + 59 * 60_000)]) {
      expect(shouldTriggerCollect(lastEvening, now)).toBe(true);
      expect(shouldTriggerCollect(thisMorning, now)).toBe(false);
    }
  });

  it("does not trigger for a collection dated in the future (clock skew)", () => {
    expect(shouldTriggerCollect(hoursAgo(-2), NOW)).toBe(false);
  });
});

describe("dispatchCollect", () => {
  function fakeFetch(status: number) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(status === 204 ? null : "{}", { status });
    }) as typeof globalThis.fetch;
    return { fetch, calls };
  }

  it("asks GitHub to run the collect workflow on main", async () => {
    const { fetch, calls } = fakeFetch(204);
    const result = await dispatchCollect({ fetch, token: "tok-123", repository: "mat37dev/vigie" });

    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.github.com/repos/mat37dev/vigie/actions/workflows/collect.yml/dispatches");
    expect(calls[0].init.method).toBe("POST");
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("authorization")).toBe("Bearer tok-123");
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("x-github-api-version")).toBe("2022-11-28");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ref: "main" });
  });

  it("reports the status GitHub refused with", async () => {
    const { fetch } = fakeFetch(401);
    expect(await dispatchCollect({ fetch, token: "bad", repository: "mat37dev/vigie" })).toEqual({ ok: false, status: 401 });
  });
});

describe("isAuthorizedCron", () => {
  it("accepts the bearer secret", () => {
    expect(isAuthorizedCron("Bearer s3cret", "s3cret")).toBe(true);
  });

  it("refuses a wrong or missing secret", () => {
    expect(isAuthorizedCron("Bearer nope", "s3cret")).toBe(false);
    expect(isAuthorizedCron("Bearer s3cret-longer", "s3cret")).toBe(false);
    expect(isAuthorizedCron("s3cret", "s3cret")).toBe(false);
    expect(isAuthorizedCron(null, "s3cret")).toBe(false);
  });

  it("refuses everything when no secret is set", () => {
    expect(isAuthorizedCron("Bearer ", "")).toBe(false);
    expect(isAuthorizedCron("Bearer undefined", undefined)).toBe(false);
    expect(isAuthorizedCron(null, undefined)).toBe(false);
  });
});
