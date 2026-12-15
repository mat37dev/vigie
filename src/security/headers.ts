// Imported by next.config.ts and by the proxy: no path aliases and no Node.js modules here.

type Env = Record<string, string | undefined>;

export type Header = { key: string; value: string };

/**
 * The content security policy. Scripts and styles may be inline: the pages are prerendered shells
 * (`cacheComponents`), and the inline scripts Next.js writes in them cannot carry a per-request nonce. Everything
 * else is limited to the site itself, and no other site may frame it. Development adds `'unsafe-eval'`, which
 * React uses there to rebuild server error stacks.
 */
export function contentSecurityPolicy(options: { development: boolean }): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${options.development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // The thumbnails of the YouTube videos in the official feed (src/public/youtube.ts).
    "img-src 'self' data: blob: https://i.ytimg.com",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join("; ");
}

/** The headers sent with every response, whatever the scheme. */
export function securityHeaders(options: { development: boolean }): Header[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  ];
}

/** Whether the site is served over HTTPS, according to `BETTER_AUTH_URL`; null when it is not set. */
export function servedOverHttps(env: Env = process.env): boolean | null {
  const value = env.BETTER_AUTH_URL?.trim();
  if (!value) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("BETTER_AUTH_URL must be an absolute address, such as https://example.org");
  }
  return url.protocol === "https:";
}

const HSTS = "max-age=31536000";

/**
 * The `Strict-Transport-Security` value, only when `BETTER_AUTH_URL` is an HTTPS address: an instance served
 * over plain HTTP on a local network has no HTTPS to pin. Read at request time rather than in next.config.ts,
 * whose headers are fixed at build time, since the same build (a container image) can be started with another
 * address. An invalid address sends nothing here; the authentication setup reports it.
 */
export function strictTransportSecurity(env: Env = process.env): string | null {
  try {
    return servedOverHttps(env) === true ? HSTS : null;
  } catch {
    return null;
  }
}
