import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/revalidate/route";

const revalidateTag = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidateTag }));

const SECRET = "test-only-cron-secret";

beforeEach(() => {
  revalidateTag.mockClear();
  vi.stubEnv("CRON_SECRET", SECRET);
});
afterEach(() => void vi.unstubAllEnvs());

function call(body?: string, authorization: string | null = `Bearer ${SECRET}`) {
  return POST(
    new Request("http://localhost/api/revalidate", {
      method: "POST",
      headers: authorization === null ? {} : { Authorization: authorization },
      body,
    }),
  );
}

describe("POST /api/revalidate", () => {
  it.each([
    ["without a secret", null],
    ["with another secret", "Bearer test-only-cron-secreT"],
    ["with a longer secret", `Bearer ${SECRET}x`],
    ["without the scheme", SECRET],
  ])("refuses a call %s, and expires nothing", async (_name, authorization) => {
    const response = await call(undefined, authorization);

    expect(response.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("refuses every call when the host has no secret", async () => {
    vi.stubEnv("CRON_SECRET", "");

    expect((await call(undefined, "Bearer ")).status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("expires every public page at once when no tag is named", async () => {
    const response = await call();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ expired: ["public"] });
    // `expire: 0`: the next visit waits for fresh data. A named profile would first serve the old data once more.
    expect(revalidateTag.mock.calls).toEqual([["public", { expire: 0 }]]);
  });

  it("expires the tags named", async () => {
    const response = await call(JSON.stringify({ tags: ["pack:salesforce", "pack:design-web"] }));

    expect(await response.json()).toEqual({ expired: ["pack:salesforce", "pack:design-web"] });
    expect(revalidateTag.mock.calls.map(([tag]) => tag)).toEqual(["pack:salesforce", "pack:design-web"]);
  });

  it.each([
    ["an unknown tag", JSON.stringify({ tags: ["public", "_N_T_/fr"] })],
    ["a body that is not JSON", "tags=public"],
    ["a body too long to be a list of tags", JSON.stringify({ tags: ["public"], filler: "x".repeat(20_000) })],
  ])("refuses %s, and expires nothing", async (_name, body) => {
    expect((await call(body)).status).toBe(400);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
