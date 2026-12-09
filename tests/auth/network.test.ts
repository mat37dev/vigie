import { describe, expect, it } from "vitest";
import { isAddressOrRange, readIpAddressOptions, usesSecureCookies } from "@/auth/network";

describe("readIpAddressOptions", () => {
  it("keeps the library defaults when nothing is set", () => {
    expect(readIpAddressOptions({})).toEqual({});
    expect(readIpAddressOptions({ IP_ADDRESS_HEADERS: " ", TRUSTED_PROXIES: "" })).toEqual({});
  });

  it("reads comma-separated headers in lower case and trusted proxies as written", () => {
    expect(
      readIpAddressOptions({
        IP_ADDRESS_HEADERS: "X-Real-IP, cf-connecting-ip",
        TRUSTED_PROXIES: "172.18.0.2, 10.0.0.0/24 ,fd00::/8,",
      }),
    ).toEqual({
      ipAddressHeaders: ["x-real-ip", "cf-connecting-ip"],
      trustedProxies: ["172.18.0.2", "10.0.0.0/24", "fd00::/8"],
    });
  });

  it("throws on a malformed entry instead of ignoring it", () => {
    expect(() => readIpAddressOptions({ TRUSTED_PROXIES: "10.0.0.0/24, proxy.local" })).toThrow(
      /TRUSTED_PROXIES: "proxy.local"/,
    );
    expect(() => readIpAddressOptions({ IP_ADDRESS_HEADERS: "x real ip" })).toThrow(/IP_ADDRESS_HEADERS/);
  });
});

describe("isAddressOrRange", () => {
  it.each(["192.0.2.10", "10.0.0.0/8", "0.0.0.0/0", "::1", "2001:db8::/32", "fd00::/128"])("accepts %s", (entry) => {
    expect(isAddressOrRange(entry)).toBe(true);
  });

  it.each(["", "localhost", "10.0.0.0/33", "fd00::/129", "10.0.0.0/", "10.0.0.0/8x", "10.0.0/8", "10.0.0.1/1e1"])(
    "refuses %j",
    (entry) => {
      expect(isAddressOrRange(entry)).toBe(false);
    },
  );
});

describe("usesSecureCookies", () => {
  it("follows the scheme of BETTER_AUTH_URL", () => {
    expect(usesSecureCookies({ BETTER_AUTH_URL: "https://vigie.example.org", NODE_ENV: "production" })).toBe(true);
    expect(usesSecureCookies({ BETTER_AUTH_URL: "http://192.168.1.20:3000", NODE_ENV: "production" })).toBe(false);
    expect(usesSecureCookies({ BETTER_AUTH_URL: "https://localhost:3000", NODE_ENV: "development" })).toBe(true);
  });

  it("falls back to the environment when BETTER_AUTH_URL is not set", () => {
    expect(usesSecureCookies({ NODE_ENV: "production" })).toBe(true);
    expect(usesSecureCookies({ NODE_ENV: "development" })).toBe(false);
  });

  it("throws on an address that is not absolute", () => {
    expect(() => usesSecureCookies({ BETTER_AUTH_URL: "vigie.example.org" })).toThrow(/BETTER_AUTH_URL/);
  });
});
