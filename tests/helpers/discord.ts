import { vi } from "vitest";
import type { WebhookDeps } from "@/discord/webhook";

/** A webhook address of the right shape, for no real channel. */
export const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/s3cr3t-T0ken_abc";
export const TOKEN = "s3cr3t-T0ken_abc";

type Call = { url: string; init: RequestInit };

/** A fake fetch that records each call and answers with `answer`. */
export function fakeFetch(answer: (call: Call) => Promise<Response> | Response = () => new Response(null, { status: 204 })) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return answer(call);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

/** A Discord that never answers: the call only ends when its time limit aborts it. */
export function hangingFetch() {
  return fakeFetch(
    ({ init }) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );
}

/** What posting needs, with a webhook for the pack `design-web` and the log lines kept in `lines`. */
export function webhookDeps(overrides: Partial<WebhookDeps> = {}): WebhookDeps & { lines: string[] } {
  const lines: string[] = [];
  return {
    env: { DISCORD_WEBHOOK_URL_DESIGN_WEB: WEBHOOK },
    fetch: fakeFetch().fetch,
    log: (line) => lines.push(line),
    lines,
    ...overrides,
  };
}
