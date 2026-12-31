import { describe, expect, it } from "vitest";
import { publicArticlePath } from "@/articles/paths";
import { publicHomePath, publicItemPath, publicPackPath, publicSiteMethodPath } from "@/public/params";
import { robotsRules } from "@/public/robots";

const ORIGIN = "https://vigie.example.org";

/** Whether the rules let a crawler read a path: the longest matching rule wins (RFC 9309); these have no wildcard. */
function allowed(path: string): boolean {
  const { rules } = robotsRules(ORIGIN);
  const [rule] = [rules].flat();
  const longest = (patterns: string | string[] | undefined) =>
    Math.max(-1, ...[patterns ?? []].flat().filter((pattern) => path.startsWith(pattern)).map((pattern) => pattern.length));
  return longest(rule.allow) >= longest(rule.disallow);
}

describe("robotsRules", () => {
  it("applies to every crawler and points to the sitemap of the same origin", () => {
    const robots = robotsRules(ORIGIN);

    expect([robots.rules].flat().map((rule) => rule.userAgent)).toEqual(["*"]);
    expect(robots.sitemap).toBe("https://vigie.example.org/sitemap.xml");
  });

  it.each(["/fr/app", "/en/app", "/fr/app/inbox", "/en/app/items/12", "/fr/login", "/en/login", "/api/auth/ok", "/api/cron/collect"])(
    "keeps crawlers out of %s",
    (path) => {
      expect(allowed(path)).toBe(false);
    },
  );

  it.each([
    "/",
    "/sitemap.xml",
    publicHomePath("fr"),
    publicSiteMethodPath("en"),
    publicItemPath("fr", 12),
    // Words that start like a private section: a wildcard such as /*/app would block these pages.
    publicPackPath("en", "app-stores"),
    publicArticlePath("fr", "salesforce", "app-builder-tips"),
    publicArticlePath("en", "salesforce", "login-flows"),
    "/fr/packs/salesforce/feed.xml",
  ])("lets crawlers read %s", (path) => {
    expect(allowed(path)).toBe(true);
  });
});
