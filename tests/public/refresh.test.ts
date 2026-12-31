import { describe, expect, it, vi } from "vitest";
import { refreshPublicPages } from "@/public/refresh";

const SECRET = "test-only-cron-secret";
const ENV = { CRON_SECRET: SECRET, SITE_URL: "https://vigie.example.org" };

function setup(answer: () => Promise<Response> = async () => Response.json({ expired: ["public"] })) {
  const lines: { log: string[]; warn: string[] } = { log: [], warn: [] };
  const fetch = vi.fn<typeof globalThis.fetch>(answer);
  const run = (env: Record<string, string | undefined>) =>
    refreshPublicPages({ env, fetch, log: (line) => lines.log.push(line), warn: (line) => lines.warn.push(line) });
  return { lines, fetch, run };
}

describe("refreshPublicPages", () => {
  it("asks the site to expire every public page, with the secret in the header", async () => {
    const { fetch, lines, run } = setup();

    expect(await run(ENV)).toBe(true);

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe("https://vigie.example.org/api/revalidate");
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ tags: ["public"] }),
      // The secret goes to the address given, and nowhere it would redirect to.
      redirect: "error",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(lines.warn).toEqual([]);
    expect(lines.log).toHaveLength(1);
  });

  it("takes the address from REVALIDATE_URL, then SITE_URL, then BETTER_AUTH_URL", async () => {
    const { fetch, run } = setup();

    await run({ CRON_SECRET: SECRET, REVALIDATE_URL: "http://app:3000/", SITE_URL: "https://a.example", BETTER_AUTH_URL: "https://b.example" });
    await run({ CRON_SECRET: SECRET, REVALIDATE_URL: " ", SITE_URL: "https://a.example/fr", BETTER_AUTH_URL: "https://b.example" });
    await run({ CRON_SECRET: SECRET, SITE_URL: "", BETTER_AUTH_URL: "https://b.example" });

    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "http://app:3000/api/revalidate",
      "https://a.example/api/revalidate",
      "https://b.example/api/revalidate",
    ]);
  });

  it.each([
    ["no secret", { SITE_URL: ENV.SITE_URL }, "CRON_SECRET"],
    ["an empty secret", { ...ENV, CRON_SECRET: "  " }, "CRON_SECRET"],
    ["no address", { CRON_SECRET: SECRET }, "SITE_URL"],
    ["an address that is not one", { CRON_SECRET: SECRET, SITE_URL: "vigie" }, "SITE_URL"],
    ["an address that is not http", { CRON_SECRET: SECRET, SITE_URL: "file:///etc" }, "SITE_URL"],
  ])("only warns with %s, and calls nothing", async (_name, env, named) => {
    const { fetch, lines, run } = setup();

    expect(await run(env)).toBe(false);

    expect(fetch).not.toHaveBeenCalled();
    expect(lines.warn).toHaveLength(1);
    expect(lines.warn[0]).toContain(named);
  });

  it("only warns when the site refuses the call or cannot be reached, without writing the secret", async () => {
    const refused = setup(async () => new Response("no", { status: 401 }));
    expect(await refused.run(ENV)).toBe(false);
    expect(refused.lines.warn).toHaveLength(1);
    expect(refused.lines.warn[0]).toContain("401");

    const down = setup(async () => Promise.reject(new Error(`connect ECONNREFUSED Bearer ${SECRET}`)));
    expect(await down.run(ENV)).toBe(false);
    expect(down.lines.warn).toHaveLength(1);
    expect(down.lines.warn[0]).not.toContain(SECRET);
  });
});
