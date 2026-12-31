import { PUBLIC_TAG } from "./cache-tags";

/** The settings that can hold the address of the site, the first one set wins. */
const ADDRESSES = ["REVALIDATE_URL", "SITE_URL", "BETTER_AUTH_URL"] as const;
const TIMEOUT_MS = 15_000;

type RefreshDeps = {
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  log: (line: string) => void;
  warn: (line: string) => void;
};

function httpUrl(value: string): URL | null {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url : null;
}

/**
 * Asks the site to expire its public pages, for a script that changed the database from outside it. Never throws:
 * the change is made, and the pages follow by themselves when their entries reach their age. False when the site was
 * not told. The secret is only sent to the address set, and never written.
 */
export async function refreshPublicPages({ env, fetch, log, warn }: RefreshDeps): Promise<boolean> {
  const failed = (reason: string) => {
    warn(`Public pages not refreshed: ${reason}. They follow within half an hour.`);
    return false;
  };
  const secret = env.CRON_SECRET?.trim();
  if (!secret) {
    return failed("CRON_SECRET is not set");
  }
  const name = ADDRESSES.find((candidate) => env[candidate]?.trim());
  if (!name) {
    return failed("no address of the site is set (SITE_URL)");
  }
  const site = httpUrl(env[name]!.trim());
  if (!site) {
    return failed(`${name} is not an http(s) address`);
  }

  try {
    const response = await fetch(new URL("/api/revalidate", site), {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ tags: [PUBLIC_TAG] }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      return failed(`the site answered ${response.status}`);
    }
  } catch (error) {
    // The type alone: a message could repeat the request.
    return failed(`the site could not be reached (${error instanceof Error ? error.name : "unknown error"})`);
  }
  log("Public pages refreshed");
  return true;
}
