import type { DigestLang } from "./fields";

/*
 * A short Discord message when a digest is published, posted to a webhook of the pack's server. The webhook
 * address is a secret (anyone holding it can post): it comes from the environment, one variable per pack, and is
 * never written to the logs or the repository. Posting is best effort: the digest is published first, and a
 * failed post is only reported.
 */

/** How long the post may take before it is given up: publishing waits for it, so it stays short. */
export const DISCORD_TIMEOUT_MS = 5_000;

/** Discord refuses a message longer than this. */
const DISCORD_CONTENT_MAX_LENGTH = 2_000;

/** The hosts of Discord webhooks; the second is the older domain, still served. */
const DISCORD_HOSTS = ["discord.com", "discordapp.com"];
const WEBHOOK_PATH = /^\/api\/webhooks\/\d+\/[\w-]+$/;

/** The variable holding a pack's webhook address: `DISCORD_WEBHOOK_URL_DESIGN_WEB` for the pack `design-web`. */
export function discordWebhookVariable(packId: string): string {
  return `DISCORD_WEBHOOK_URL_${packId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** A Discord webhook address (https, on a Discord host, at `/api/webhooks/<id>/<token>`), or null for anything else. */
export function parseDiscordWebhookUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const plain = url.protocol === "https:" && url.port === "" && url.username === "" && url.password === "";
    return plain && DISCORD_HOSTS.includes(url.hostname) && WEBHOOK_PATH.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Text on one line with Discord's inline marks escaped (emphasis, code, spoilers, masked links, `<@…>`
 * mentions), so a title shows as typed. The message puts it after other words, so line-start marks cannot apply.
 */
export function escapeDiscord(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[\\*_~`|<>[\]]/g, (character) => `\\${character}`);
}

/** The published digest a message announces. */
export type DigestAnnouncement = {
  packId: string;
  /** The pack's name in the digest's language. */
  packName: string;
  title: string;
  lang: DigestLang;
  /** The path of the public page, which the origin completes. */
  path: string;
};

export type DiscordDeps = {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** Where a failure is reported. It never receives the webhook address. */
  log: (message: string) => void;
  /** The site's origin, for the absolute link to the digest. */
  origin: string;
  /** The message in the digest's language, from its escaped title, the pack's name and the link. */
  message: (lang: DigestLang, values: { title: string; pack: string; url: string }) => string | Promise<string>;
  timeoutMs?: number;
};

/** `off` when the pack has no valid webhook, else whether Discord took the message. */
export type AnnounceOutcome = "off" | "sent" | "failed";

/** An error as a line for the logs, with the webhook address taken out wherever it appears. */
function describe(error: unknown, url: string): string {
  if (!(error instanceof Error)) {
    return "unknown error";
  }
  const message = `${error.name}: ${error.message}`.split(url).join("[webhook]");
  // The token alone, as an error might quote the path without the origin.
  const token = url.split("/").at(-1) ?? "";
  return (token ? message.split(token).join("[token]") : message).replace(/\s+/g, " ").trim();
}

/**
 * Posts the message of a published digest to the pack's webhook, if it has one. Mentions are disabled, so a
 * title cannot ping anyone. Never throws: the outcome says whether the message went out.
 */
export async function announceDigest(deps: DiscordDeps, digest: DigestAnnouncement): Promise<AnnounceOutcome> {
  const variable = discordWebhookVariable(digest.packId);
  const configured = deps.env[variable];
  if (!configured) {
    return "off";
  }
  const url = parseDiscordWebhookUrl(configured);
  if (url === null) {
    deps.log(`[discord] ${variable} is not a Discord webhook address: ignored`);
    return "off";
  }
  try {
    const words = await deps.message(digest.lang, {
      title: escapeDiscord(digest.title),
      pack: escapeDiscord(digest.packName),
      url: `${deps.origin}${digest.path}`,
    });
    const content = words.slice(0, DISCORD_CONTENT_MAX_LENGTH);
    const response = await deps.fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? DISCORD_TIMEOUT_MS),
      redirect: "error",
    });
    if (response.ok) {
      return "sent";
    }
    deps.log(`[discord] the message for a digest of ${digest.packId} was refused: HTTP ${response.status}`);
  } catch (error) {
    deps.log(`[discord] the message for a digest of ${digest.packId} could not be sent: ${describe(error, url)}`);
  }
  return "failed";
}
