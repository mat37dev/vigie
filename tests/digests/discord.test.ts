import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { packs } from "@/db/schema";
import { saveDigestCommand, startDigestCommand } from "@/digests/commands";
import { announceDigest, type DigestAnnouncement, type DiscordDeps } from "@/digests/discord";
import { getPublishedDigest } from "@/digests/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { fakeFetch, WEBHOOK, webhookDeps } from "../helpers/discord";
import { addPack, addUser } from "../helpers/inbox";
import { makePack } from "../helpers/packs";

const announcement: DigestAnnouncement = {
  packId: "design-web",
  packName: "Design web",
  title: "Week of *7 December* @everyone <@123>",
  lang: "fr",
  path: "/fr/packs/design-web/digests/2026-12-07-fr",
};

function deps(overrides: Partial<DiscordDeps> = {}): DiscordDeps {
  return {
    ...webhookDeps(),
    origin: "https://vigie.example.org",
    message: (lang, { title, pack, url }) => `[${lang}] ${pack}: ${title} ${url}`,
    ...overrides,
  };
}

describe("announceDigest", () => {
  it("posts the title, the pack and the link, with mentions disabled and a time limit", async () => {
    const { fetch, calls } = fakeFetch();

    expect(await announceDigest(deps({ fetch }), announcement)).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(WEBHOOK);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toEqual({ "Content-Type": "application/json" });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      content: "[fr] Design web: Week of \\*7 December\\* @everyone \\<@123\\> https://vigie.example.org/fr/packs/design-web/digests/2026-12-07-fr",
      allowed_mentions: { parse: [] },
    });
  });

  it("says in the log that the message of a digest failed", async () => {
    const lines: string[] = [];
    const { fetch } = fakeFetch(() => new Response("nope", { status: 404 }));

    expect(await announceDigest(deps({ fetch, log: (line) => lines.push(line) }), announcement)).toBe("failed");
    expect(lines).toEqual(["[discord] the message for a digest of design-web was refused: HTTP 404"]);
  });
});

describe("publishing a digest", () => {
  const ALICE: SessionUser = { id: "alice", email: "alice@example.com", name: "Alice", handle: "alice" };
  const NOW = new Date("2026-12-09T09:00:00Z");
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
    await addPack(db, "design-web");
    const config = makePack("design-web", []).config;
    await db.update(packs).set({ config: { ...config, name: { fr: "Design web", en: "Web design" } } }).where(eq(packs.id, "design-web"));
    await addUser(db, "alice");
  });

  afterEach(async () => {
    await closeTestDb(db);
  });

  async function start(lang = "en"): Promise<number> {
    const result = await startDigestCommand(
      {
        db,
        getUser: async () => ALICE,
        draftTexts: async () => ({ title: "Draft", empty: "Nothing." }),
        origin: "https://vigie.example.org",
        now: () => NOW,
      },
      { pack: "design-web", lang },
    );
    return (result as { digestId: number }).digestId;
  }

  const fields = { title: "Web design: week of 7 December", body: "Text.", lang: "en", items: [] as string[] };

  it("announces it once published, with the pack's name and page in the digest's language", async () => {
    const id = await start();
    const announce = vi.fn(async () => "sent" as const);
    const save = (publish: boolean, body = "Text.") =>
      saveDigestCommand({ db, getUser: async () => ALICE, now: () => NOW, announce }, { digest: String(id), publish, fields: { ...fields, body } });

    expect(await save(false)).toMatchObject({ status: "done", outcome: "saved" });
    expect(announce).not.toHaveBeenCalled();
    expect(await save(true)).toEqual({ status: "done", digestId: id, outcome: "published", version: expect.any(String), discord: "sent" });
    expect(announce).toHaveBeenCalledExactlyOnceWith({
      packId: "design-web",
      packName: "Web design",
      title: "Web design: week of 7 December",
      lang: "en",
      path: "/en/packs/design-web/digests/2026-12-07-en",
    });
    // A correction is not news: no second message.
    expect(await save(true, "Fixed.")).toMatchObject({ status: "done", outcome: "corrected" });
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it("keeps the digest published when the message fails, and says so", async () => {
    const id = await start();
    const result = await saveDigestCommand(
      { db, getUser: async () => ALICE, now: () => NOW, announce: async () => "failed" },
      { digest: String(id), publish: true, fields },
    );

    expect(result).toMatchObject({ status: "done", outcome: "published", discord: "failed" });
    expect(await getPublishedDigest(db, "design-web", "2026-12-07", "en")).not.toBeNull();
  });

  it("posts through the real announcer with a fake webhook, end to end", async () => {
    const id = await start("fr");
    const { fetch, calls } = fakeFetch();
    const d = deps({ fetch });
    await saveDigestCommand(
      { db, getUser: async () => ALICE, now: () => NOW, announce: (digest) => announceDigest(d, digest) },
      { digest: String(id), publish: true, fields: { ...fields, title: "Design web : semaine du 7", lang: "fr" } },
    );

    expect(JSON.parse(String(calls[0].init.body)).content).toBe(
      "[fr] Design web: Design web : semaine du 7 https://vigie.example.org/fr/packs/design-web/digests/2026-12-07-fr",
    );
  });
});
