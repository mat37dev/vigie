import { describe, expect, it } from "vitest";
import { migrationUrl } from "@/db/migrate";

describe("migrationUrl", () => {
  it("is MIGRATION_DATABASE_URL when it is set", () => {
    expect(
      migrationUrl({ MIGRATION_DATABASE_URL: "postgres://u:p@direct.example.com/db", DATABASE_URL: "postgres://u:p@pool.example.com/db" }),
    ).toEqual({ url: "postgres://u:p@direct.example.com/db", from: "MIGRATION_DATABASE_URL" });
  });

  it("is DATABASE_URL as it is for an ordinary server", () => {
    expect(migrationUrl({ DATABASE_URL: "postgres://u:p@db.example.com:5432/vigie?sslmode=verify-full" })).toEqual({
      url: "postgres://u:p@db.example.com:5432/vigie?sslmode=verify-full",
      from: "DATABASE_URL",
    });
  });

  it("turns a Neon pooled address into the direct one, keeping everything else", () => {
    expect(
      migrationUrl({
        DATABASE_URL: "postgresql://owner:secret@ep-cool-name-a1b2c3-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=verify-full",
      }),
    ).toEqual({
      url: "postgresql://owner:secret@ep-cool-name-a1b2c3.eu-central-1.aws.neon.tech/neondb?sslmode=verify-full",
      from: "DATABASE_URL, without its connection pooler",
    });
  });

  it("leaves alone a host that only contains the word elsewhere", () => {
    const url = "postgres://u:p@pooler-db.example.com/vigie";
    expect(migrationUrl({ DATABASE_URL: url })).toEqual({ url, from: "DATABASE_URL" });
  });

  it("ignores blank values and is null without any address", () => {
    expect(migrationUrl({ MIGRATION_DATABASE_URL: "  ", DATABASE_URL: "postgres://u:p@h/db" })?.from).toBe("DATABASE_URL");
    expect(migrationUrl({})).toBeNull();
    expect(migrationUrl({ DATABASE_URL: " " })).toBeNull();
  });

  it("keeps a value it cannot read as an address unchanged, for the driver to report", () => {
    expect(migrationUrl({ DATABASE_URL: "not a url" })).toEqual({ url: "not a url", from: "DATABASE_URL" });
  });
});
