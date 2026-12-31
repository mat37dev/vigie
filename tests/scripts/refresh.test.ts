import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const scripts = fileURLToPath(new URL("../../scripts", import.meta.url));
const read = (file: string) => readFileSync(path.join(scripts, file), "utf8");

/** The commands that open the database without changing anything a visitor sees. */
const NOTHING_PUBLIC = [
  // An account: its name is public only through what its owner keeps later.
  "create-user.ts",
];

describe("the commands that change the database", () => {
  const withDatabase = readdirSync(scripts).filter((file) => /from "\.\.\/src\/db\/client"/.test(read(file)));

  it("refresh the public pages once the database is closed, whatever happened before", () => {
    expect(withDatabase).toContain("collect.ts");

    // A new command either refreshes the pages or is listed above with the reason why not.
    const silent = withDatabase.filter((file) => !/finally \{\n {4}await closeDb\(\);[\s\S]*await refreshPublicPages\(/.test(read(file)));
    expect(silent).toEqual(NOTHING_PUBLIC);
  });
});
