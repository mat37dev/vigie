import { describe, expect, it } from "vitest";
import { discordWebhookVariable, escapeDiscord, parseDiscordWebhookUrl, postToDiscord } from "@/discord/webhook";
import { fakeFetch, hangingFetch, TOKEN, WEBHOOK, webhookDeps } from "../helpers/discord";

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

describe("postToDiscord", () => {
  const post = { packId: "design-web", subject: "a test", words: () => "Hello" };

  it("posts the words once, with mentions disabled, a time limit and no redirect", async () => {
    const { fetch, calls } = fakeFetch();

    expect(await postToDiscord(webhookDeps({ fetch }), post)).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(WEBHOOK);
    expect(calls[0].init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error" });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ content: "Hello", allowed_mentions: { parse: [] } });
  });

  it("asks Discord not to preview the links when told so", async () => {
    const { fetch, calls } = fakeFetch();

    await postToDiscord(webhookDeps({ fetch }), { ...post, previews: false });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ content: "Hello", allowed_mentions: { parse: [] }, flags: 4 });
  });

  it("does nothing, and writes no words, for a pack without a webhook", async () => {
    const { fetch, calls } = fakeFetch();
    const deps = webhookDeps({ fetch, env: { DISCORD_WEBHOOK_URL_SALESFORCE: WEBHOOK } });
    let written = false;

    expect(await postToDiscord(deps, { ...post, words: () => ((written = true), "Hello") })).toBe("off");
    expect(calls).toHaveLength(0);
    expect(written).toBe(false);
    expect(deps.lines).toEqual([]);
  });

  it("ignores an address that is not a Discord webhook, and says so without writing it", async () => {
    const { fetch, calls } = fakeFetch();
    const deps = webhookDeps({ fetch, env: { DISCORD_WEBHOOK_URL_DESIGN_WEB: "https://evil.example/api/webhooks/1/leak-me" } });

    expect(await postToDiscord(deps, post)).toBe("off");
    expect(calls).toHaveLength(0);
    expect(deps.lines).toEqual(["[discord] DISCORD_WEBHOOK_URL_DESIGN_WEB is not a Discord webhook address: ignored"]);
    expect(deps.lines.join("\n")).not.toContain("leak-me");
  });

  it("reports a refused message, a rate limit included, without trying again", async () => {
    for (const status of [404, 429, 500]) {
      const { fetch, calls } = fakeFetch(() => new Response("nope", { status, headers: { "Retry-After": "1" } }));
      const deps = webhookDeps({ fetch });

      expect(await postToDiscord(deps, post)).toBe("failed");
      expect(calls).toHaveLength(1);
      expect(deps.lines).toEqual([`[discord] the message for a test of design-web was refused: HTTP ${status}`]);
    }
  });

  it("reports a network failure, never writing the address or its token", async () => {
    const deps = webhookDeps({
      fetch: fakeFetch(() => {
        throw new TypeError(`fetch failed for ${WEBHOOK} (token ${TOKEN})`);
      }).fetch,
    });

    expect(await postToDiscord(deps, post)).toBe("failed");
    expect(deps.lines).toHaveLength(1);
    expect(deps.lines[0]).toContain("TypeError");
    expect(deps.lines[0]).not.toContain(TOKEN);
    expect(deps.lines[0]).not.toContain("api/webhooks/123456789012345678");
  });

  it("gives up after the time limit", async () => {
    const deps = webhookDeps({ fetch: hangingFetch().fetch, timeoutMs: 20 });

    expect(await postToDiscord(deps, post)).toBe("failed");
    expect(deps.lines[0]).toMatch(/could not be sent: TimeoutError/);
  });
});
