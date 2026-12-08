import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { privateRedirect, signOutTarget } from "@/auth/gate";

describe("privateRedirect", () => {
  it("sends a private path without a session cookie to the login page of the same locale", () => {
    expect(privateRedirect("/fr/app/inbox", false)).toBe("/fr/login");
    expect(privateRedirect("/en/app/sources", false)).toBe("/en/login");
    expect(privateRedirect("/en/app", false)).toBe("/en/login");
    expect(privateRedirect("/fr/app/", false)).toBe("/fr/login");
  });

  it("lets a private path through when a session cookie is present", () => {
    expect(privateRedirect("/fr/app/inbox", true)).toBeNull();
  });

  it("leaves public paths and the login page untouched", () => {
    for (const path of ["/", "/fr", "/en", "/fr/login", "/en/login", "/fr/application", "/fr/apps/inbox", "/fr/x/app"]) {
      expect(privateRedirect(path, false), path).toBeNull();
    }
  });

  it("leaves a path with an unknown locale to the locale routing", () => {
    for (const path of ["/de/app/inbox", "/app/inbox", "//app/inbox", "/%2e/app"]) {
      expect(privateRedirect(path, false), path).toBeNull();
    }
  });

  it("is not bypassed by an encoded segment", () => {
    expect(privateRedirect("/fr/%61pp/inbox", false)).toBe("/fr/login");
    expect(privateRedirect("/fr/%E0%A4%A/inbox", false)).toBeNull();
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
