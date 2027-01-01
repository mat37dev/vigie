import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { review } from "@/app/[locale]/app/items/[id]/actions";
import type { Db } from "@/db/client";
import { getSheetReviews } from "@/reviews/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { fakeFetch, WEBHOOK } from "../helpers/discord";
import { addItem, addPack, addUser } from "../helpers/inbox";

/* The action runs for real, against a test database; only Next.js, the session and Discord are stood in for. */

const app = vi.hoisted(() => ({
  db: null as unknown,
  user: { id: "ada", email: "ada@example.com", name: "Ada", handle: "ada" },
  /** What the action left to run after the response. */
  later: [] as Array<() => Promise<void>>,
}));

vi.mock("@/db/client", () => ({ getDb: () => app.db }));
vi.mock("@/auth/session", () => ({ getSessionUser: async () => app.user, loginPath: () => "/en/login" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void app.later.push(task) }));
vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
    (key: string, values: { name: string; title: string; url: string }) =>
      `${locale} ${namespace}.${key} ${values.name} ${values.title} ${values.url}`,
}));

let db: Db;
let itemId: number;

beforeEach(async () => {
  db = await createTestDb();
  app.db = db;
  app.later = [];
  await addPack(db, "salesforce");
  await addUser(db, "ada");
  itemId = await addItem(db, "salesforce", { state: "retained", title: "Kept" });
  vi.stubEnv("SITE_URL", "https://vigie.example.org");
  vi.stubEnv("DISCORD_WEBHOOK_URL_SALESFORCE", WEBHOOK);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await closeTestDb(db);
});

function ask() {
  const form = new FormData();
  for (const [name, value] of Object.entries({ locale: "fr", intent: "request", item: String(itemId), note: "Secret note" })) {
    form.set(name, value);
  }
  return review(null, form);
}

describe("the review action", () => {
  it("answers the member before anything is sent to Discord, then sends one message", async () => {
    const { fetch, calls } = fakeFetch();
    vi.stubGlobal("fetch", fetch);

    expect(await ask()).toEqual({ status: "done", itemId, intent: "request" });
    expect((await getSheetReviews(db, itemId)).open).not.toBeNull();
    expect(calls).toHaveLength(0);
    expect(app.later).toHaveLength(1);

    await app.later[0]();
    expect(calls.map((call) => JSON.parse(String(call.init.body)).content)).toEqual([
      `fr ReviewNotice.requested Ada Kept https://vigie.example.org/fr/app/items/${itemId}`,
    ]);
  });

  it("leaves nothing for later when the request was already open", async () => {
    await ask();
    app.later = [];

    expect(await ask()).toMatchObject({ status: "unchanged" });
    expect(app.later).toEqual([]);
  });

  it("only writes a line in the server log when Discord fails", async () => {
    vi.stubGlobal("fetch", fakeFetch(() => new Response(null, { status: 429 })).fetch);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await ask()).toMatchObject({ status: "done" });
    await expect(app.later[0]()).resolves.toBeUndefined();
    expect(log.mock.calls).toEqual([["[discord] the message for a review of salesforce was refused: HTTP 429"]]);
    log.mockRestore();
  });
});
