/*
 * A request to the auth handler built from the request being served. The pages go through the handler rather
 * than the server-side API whenever the library's rate limit must apply, as for signing in.
 */

// Request headers the auth handler needs to check the origin and to rate-limit by client.
const FORWARDED_HEADERS = ["origin", "referer", "user-agent", "x-forwarded-for"];

function authUrl(requestHeaders: Headers, path: string): URL {
  const proto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim() || "http";
  const host = requestHeaders.get("host") || "localhost:3000";
  const base = process.env.BETTER_AUTH_URL || `${proto}://${host}`;
  return new URL(`/api/auth${path}`, base);
}

/**
 * A JSON POST to `/api/auth<path>` carrying the headers of the request being served that the handler needs;
 * with `withSession`, its cookies too, for an endpoint that acts on the signed-in member.
 */
export function authRequest(
  requestHeaders: Headers,
  path: string,
  body: unknown,
  { withSession = false }: { withSession?: boolean } = {},
): Request {
  const forwarded = new Headers({ "content-type": "application/json" });
  for (const name of withSession ? [...FORWARDED_HEADERS, "cookie"] : FORWARDED_HEADERS) {
    const value = requestHeaders.get(name);
    if (value) {
      forwarded.set(name, value);
    }
  }
  return new Request(authUrl(requestHeaders, path), { method: "POST", headers: forwarded, body: JSON.stringify(body) });
}
