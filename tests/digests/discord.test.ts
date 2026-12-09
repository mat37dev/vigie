import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/auth/session";
import type { Db } from "@/db/client";
import { packs } from "@/db/schema";
import { saveDigestCommand, startDigestCommand } from "@/digests/commands";
import {
  announceDigest,
  type DigestAnnouncement,
  discordWebhookVariable,
  type DiscordDeps,
  escapeDiscord,
  parseDiscordWebhookUrl,
} from "@/digests/discord";
import { getPublishedDigest } from "@/digests/queries";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addPack, addUser } from "../helpers/inbox";
import { makePack } from "../helpers/packs";

const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/s3cr3t-T0ken_abc";
const TOKEN = "s3cr3t-T0ken_abc";

const announcement: DigestAnnouncement = {
  packId: "design-web",
  packName: "Design web",
  title: "Week of *7 December* @everyone <@123>",
  lang: "fr",
  path: "/fr/packs/design-web/digests/2026-12-07-fr",
};

type Call = { url: string; init: RequestInit };

/** A fake fetch that records each call and answers with `answer`. */
function fakeFetch(answer: (call: Call) => Promise<Response> | Response = () => new Response(null, { status: 204 })) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return answer(call);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

function deps(overrides: Partial<DiscordDeps> = {}): DiscordDeps & { lines: string[] } {
  const lines: string[] = [];
  return {
    env: { DISCORD_WEBHOOK_URL_DESIGN_WEB: WEBHOOK },
    fetch: fakeFetch().fetch,
    log: (line) => lines.push(line),
    origin: "https://vigie.example.org",
    message: (lang, { title, pack, url }) => `[${lang}] ${pack}: ${title} ${url}`,
    lines,
    ...overrides,
  };
}

describe("the webhook configuration", () => {
  it("is one variable per pack, named after its id", () => {
    expect(discordWebhookVariable("design-web")).toBe("DISCORD_WEBHOOK_URL_DESIGN_WEB");
    expect(discordWebhookVariable("salesforce")).toBe("DISCORD_WEBHOOK_URL_SALESFORCE");
  });

  it("accepts Discord webhook addresses only", () => {
    expect(parseDiscordWebhookUrl(WEBHOOK)).toBe(WEBHOOK);
    expect(parseDiscordWebhookUrl(` ${WEBHOOK.replace("discord.com", "discordapp.com")} `)).toBe(WEBHOOK.replace("discord.com", "discordapp.com"));
    for (const value of [
      WEBHOOK.replace("https:", "http:"),
      WEBHOOK.replace("discord.com", "discord.com.evil.example"),
      WEBHOOK.replace("discord.com", "evil.example"),
      WEBHOOK.replace("discord.com", "discord.com:8443"),
      WEBHOOK.replace("https://", "https://user:pw@"),
      "https://discord.com/api/users/@me",
      "https://discord.com/api/webhooks/123",
      "not a url",
      "",
    ]) {
      expect(parseDiscordWebhookUrl(value), value).toBeNull();
    }
  });
});

describe("escapeDiscord", () => {
  it("escapes Discord's inline marks and keeps the text on one line", () => {
    expect(escapeDiscord("a *b* _c_ `d` ~~e~~ ||f|| [g](h) <@1>\nnext")).toBe(
      "a \\*b\\* \\_c\\_ \\`d\\` \\~\\~e\\~\\~ \\|\\|f\\|\\| \\[g\\](h) \\<@1\\> next",
    );
  });
});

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

  it("does nothing for a pack without a webhook", async () => {
    const { fetch, calls } = fakeFetch();
    const d = deps({ fetch, env: { DISCORD_WEBHOOK_URL_SALESFORCE: WEBHOOK } });

    expect(await announceDigest(d, announcement)).toBe("off");
    expect(calls).toHaveLength(0);
    expect(d.lines).toEqual([]);
  });

  it("ignores an address that is not a Discord webhook, and says so without writing it", async () => {
    const { fetch, calls } = fakeFetch();
    const d = deps({ fetch, env: { DISCORD_WEBHOOK_URL_DESIGN_WEB: "https://evil.example/api/webhooks/1/leak-me" } });

    expect(await announceDigest(d, announcement)).toBe("off");
    expect(calls).toHaveLength(0);
    expect(d.lines).toEqual(["[discord] DISCORD_WEBHOOK_URL_DESIGN_WEB is not a Discord webhook address: ignored"]);
    expect(d.lines.join("\n")).not.toContain("leak-me");
  });

  it("reports a refused message and a network failure, never writing the address or its token", async () => {
    const refused = deps({ fetch: fakeFetch(() => new Response("nope", { status: 404 })).fetch });
    expect(await announceDigest(refused, announcement)).toBe("failed");
    expect(refused.lines).toEqual(["[discord] the message for a digest of design-web was refused: HTTP 404"]);

    const broken = deps({
      fetch: fakeFetch(() => {
        throw new TypeError(`fetch failed for ${WEBHOOK} (token ${TOKEN})`);
      }).fetch,
    });
    expect(await announceDigest(broken, announcement)).toBe("failed");
    expect(broken.lines).toHaveLength(1);
    expect(broken.lines[0]).toContain("TypeError");
    expect(broken.lines[0]).not.toContain(TOKEN);
    expect(broken.lines[0]).not.toContain("api/webhooks/123456789012345678");
  });

  it("gives up after the time limit", async () => {
    const hanging = fakeFetch(
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const d = deps({ fetch: hanging.fetch, timeoutMs: 20 });

    expect(await announceDigest(d, announcement)).toBe("failed");
    expect(d.lines[0]).toMatch(/could not be sent: TimeoutError/);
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
    expect(await save(true)).toEqual({ status: "done", digestId: id, outcome: "published", discord: "sent" });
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
