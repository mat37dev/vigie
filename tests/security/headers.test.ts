import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders, strictTransportSecurity } from "@/security/headers";

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split(";").map((directive) => {
      const [name = "", ...values] = directive.trim().split(/\s+/);
      return [name, values.join(" ")];
    }),
  );
}

describe("security headers", () => {
  it("are the usual ones, without HSTS", () => {
    const headers = Object.fromEntries(securityHeaders({ development: false }).map(({ key, value }) => [key, value]));

    expect(headers).toEqual({
      "Content-Security-Policy": contentSecurityPolicy({ development: false }),
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    });
  });

  it("limit every resource to the site and forbid framing", () => {
    const policy = directives(contentSecurityPolicy({ development: false }));

    expect(policy.get("default-src")).toBe("'self'");
    expect(policy.get("script-src")).toBe("'self' 'unsafe-inline'");
    expect(policy.get("connect-src")).toBe("'self'");
    // The thumbnails of the YouTube videos of the official feed, and nothing else from outside.
    expect(policy.get("img-src")).toBe("'self' data: blob: https://i.ytimg.com");
    expect(policy.get("form-action")).toBe("'self'");
    expect(policy.get("object-src")).toBe("'none'");
    expect(policy.get("frame-ancestors")).toBe("'none'");
    // It would rewrite every address to HTTPS and break an instance served over plain HTTP.
    expect(policy.has("upgrade-insecure-requests")).toBe(false);
  });

  it("allow eval in development only", () => {
    expect(directives(contentSecurityPolicy({ development: true })).get("script-src")).toContain("'unsafe-eval'");
    expect(contentSecurityPolicy({ development: false })).not.toContain("unsafe-eval");
  });
});

describe("strictTransportSecurity", () => {
  it("is sent only when the site is served over HTTPS", () => {
    expect(strictTransportSecurity({ BETTER_AUTH_URL: "https://vigie.example.org" })).toBe("max-age=31536000");
    expect(strictTransportSecurity({ BETTER_AUTH_URL: "http://192.168.1.20:3000" })).toBeNull();
    expect(strictTransportSecurity({})).toBeNull();
    expect(strictTransportSecurity({ BETTER_AUTH_URL: "not an address" })).toBeNull();
  });
});
