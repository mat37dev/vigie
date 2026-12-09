import { isIP } from "node:net";
import { servedOverHttps } from "../security/headers";

type Env = Record<string, string | undefined>;

export type IpAddressOptions = {
  /** Headers the client address is read from, in order. Unset keeps the library default, `x-forwarded-for`. */
  ipAddressHeaders?: string[];
  /** Addresses or ranges of the proxies that append to a forwarded chain. Unset trusts single-value headers only. */
  trustedProxies?: string[];
};

// An HTTP header name is a "token" (RFC 9110, section 5.6.2).
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;
const PREFIX = /^\d{1,3}$/;

/** The comma-separated entries of a variable, trimmed, without empty ones. */
function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Whether an entry is an IP address or a CIDR range (`10.0.0.0/8`, `fd00::/8`). */
export function isAddressOrRange(entry: string): boolean {
  const slash = entry.indexOf("/");
  const address = slash === -1 ? entry : entry.slice(0, slash);
  const version = isIP(address);
  if (version === 0) {
    return false;
  }
  if (slash === -1) {
    return true;
  }
  const prefix = entry.slice(slash + 1);
  return PREFIX.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128);
}

/**
 * How the sign-in rate limit finds the client address, from `IP_ADDRESS_HEADERS` and `TRUSTED_PROXIES`. With
 * neither set, the library reads `X-Forwarded-For` and trusts it only when it holds one address: right on a
 * host that overwrites the header, such as Vercel. A typo throws instead of being ignored, because the
 * library drops an invalid proxy entry silently and the limit would then count every client as one.
 */
export function readIpAddressOptions(env: Env = process.env): IpAddressOptions {
  const options: IpAddressOptions = {};

  const headers = list(env.IP_ADDRESS_HEADERS).map((name) => name.toLowerCase());
  const badHeader = headers.find((name) => !HEADER_NAME.test(name));
  if (badHeader !== undefined) {
    throw new Error(`IP_ADDRESS_HEADERS: "${badHeader}" is not a header name`);
  }
  if (headers.length > 0) {
    options.ipAddressHeaders = headers;
  }

  const proxies = list(env.TRUSTED_PROXIES);
  const badProxy = proxies.find((entry) => !isAddressOrRange(entry));
  if (badProxy !== undefined) {
    throw new Error(`TRUSTED_PROXIES: "${badProxy}" is not an IP address or a CIDR range`);
  }
  if (proxies.length > 0) {
    options.trustedProxies = proxies;
  }

  return options;
}

/**
 * Whether session cookies carry `Secure`. They follow the scheme of `BETTER_AUTH_URL`, so that sign-in works
 * over plain HTTP on a local network (a browser drops a secure cookie set over HTTP, except on localhost).
 * Without the variable, production keeps secure cookies.
 */
export function usesSecureCookies(env: Env = process.env): boolean {
  return servedOverHttps(env) ?? env.NODE_ENV === "production";
}
