import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { privateRedirect, signOutTarget } from "@/auth/gate";

describe("privateRedirect", () => {
  it("sends a private path without a session cookie to the login page of the same locale", () => {
    expect(privateRedirect("/fr/app/inbox", false, "GET")).toBe("/fr/login");
    expect(privateRedirect("/en/app/sources", false, "GET")).toBe("/en/login");
    expect(privateRedirect("/en/app", false, "GET")).toBe("/en/login");
    expect(privateRedirect("/fr/app/", false, "GET")).toBe("/fr/login");
  });

  it("lets a private path through when a session cookie is present", () => {
    expect(privateRedirect("/fr/app/inbox", true, "GET")).toBeNull();
  });

  it("leaves public paths and the login page untouched", () => {
    for (const path of ["/", "/fr", "/en", "/fr/login", "/en/login", "/fr/application", "/fr/apps/inbox", "/fr/x/app"]) {
      expect(privateRedirect(path, false, "GET"), path).toBeNull();
    }
  });

  it("leaves a path with an unknown locale to the locale routing", () => {
    for (const path of ["/de/app/inbox", "/app/inbox", "//app/inbox", "/%2e/app"]) {
      expect(privateRedirect(path, false, "GET"), path).toBeNull();
    }
  });

  it("is not bypassed by an encoded segment", () => {
    expect(privateRedirect("/fr/%61pp/inbox", false, "GET")).toBe("/fr/login");
    expect(privateRedirect("/fr/%E0%A4%A/inbox", false, "GET")).toBeNull();
  });
});

describe("privateRedirect methods", () => {
  it("redirects page loads only, so a form action posted without a session reaches its own check", () => {
    expect(privateRedirect("/fr/app/inbox", false, "GET")).toBe("/fr/login");
    expect(privateRedirect("/fr/app/inbox", false, "HEAD")).toBe("/fr/login");
    expect(privateRedirect("/fr/app/inbox", false, "get")).toBe("/fr/login");
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect(privateRedirect("/fr/app/inbox", false, method), method).toBeNull();
    }
  });
});

describe("signOutTarget", () => {
  it("goes to the login page when the session is gone and keeps the member in the app otherwise", () => {
    expect(signOutTarget("en", true)).toBe("/en/login");
    expect(signOutTarget("fr", false)).toBe("/fr/app/inbox?signout=failed");
    expect(signOutTarget("//evil.example", true)).toBe("/fr/login");
    expect(signOutTarget(undefined, false)).toBe("/fr/app/inbox?signout=failed");
  });
});

describe("proxy matcher", () => {
  // `config` has to be a literal in `src/proxy.ts` for Next.js to read it, so the test reads it from there.
  const source = readFileSync(join(process.cwd(), "src", "proxy.ts"), "utf8");
  const literal = /matcher:\s*("(?:[^"\\]|\\.)*")/.exec(source)?.[1] ?? "";
  const matcher = new RegExp(`^${JSON.parse(literal) as string}$`);

  it("covers pages but not API routes, internals or files", () => {
    expect(matcher.test("/fr/app/inbox")).toBe(true);
    expect(matcher.test("/api/auth/sign-in/email")).toBe(false);
    expect(matcher.test("/_next/static/chunks/a.js")).toBe(false);
    expect(matcher.test("/favicon.ico")).toBe(false);
  });
});
