import { describe, expect, it } from "vitest";
import { MAX_REVALIDATE_TAGS, PACK_TAG_PREFIX, packTag, parseCacheTag, parseRevalidateRequest, PUBLIC_TAG } from "@/public/cache-tags";

describe("the cache tags of the public pages", () => {
  it("are one for every page and one per pack", () => {
    expect(PUBLIC_TAG).toBe("public");
    expect(PACK_TAG_PREFIX).toBe("pack:");
    expect(packTag("design-web")).toBe("pack:design-web");
  });

  it("are read back from a request only when they are ones the site uses", () => {
    expect(parseCacheTag("public")).toBe("public");
    expect(parseCacheTag("pack:design-web")).toBe("pack:design-web");
    for (const unknown of ["", "Public", " public", "pack:", "pack:Design", "pack:a/b", "pack:../x", "_N_T_/fr", "other", `pack:${"a".repeat(101)}`, null, undefined, 1, {}, ["public"]]) {
      expect(parseCacheTag(unknown), JSON.stringify(unknown)).toBeNull();
    }
  });
});

describe("the body of a refresh request", () => {
  it("names the tags to expire, each once", () => {
    expect(parseRevalidateRequest({ tags: ["pack:salesforce", "public", "public"] })).toEqual(["pack:salesforce", "public"]);
  });

  it("means every public page when it is empty", () => {
    expect(parseRevalidateRequest(null)).toEqual(["public"]);
    expect(parseRevalidateRequest({})).toEqual(["public"]);
  });

  it("is refused whole when a tag is unknown, or when it is not a list of tags", () => {
    const tooMany = Array.from({ length: MAX_REVALIDATE_TAGS + 1 }, (_, index) => `pack:p${index}`);
    for (const body of [{ tags: ["public", "other"] }, { tags: [] }, { tags: "public" }, { tags: tooMany }, { tag: "public" }, [], "public", 3]) {
      expect(parseRevalidateRequest(body), JSON.stringify(body)).toBeNull();
    }
  });
});
