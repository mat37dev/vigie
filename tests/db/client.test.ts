import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "@/db/client";

const CONNECTION_STRING = "postgres://app_user:s3cret-pass@db.internal.example:5432/vigie_prod";

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", CONNECTION_STRING);
});

afterEach(async () => {
  await closeDb();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("getDb", () => {
  it("survives an error on an idle connection and logs one line without connection details", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pool = (getDb() as unknown as { $client: Pool }).$client;
    // What the driver emits when the server drops an idle connection: the error carries the client.
    const error = Object.assign(new Error("Connection terminated unexpectedly"), {
      client: { host: "db.internal.example", user: "app_user", database: "vigie_prod", password: "s3cret-pass" },
    });

    expect(() => pool.emit("error", error)).not.toThrow();

    expect(logged).toHaveBeenCalledTimes(1);
    const [line, ...rest] = logged.mock.calls[0];
    expect(rest).toEqual([]);
    expect(line).toBe("[db] idle connection error: Connection terminated unexpectedly");
    for (const secret of ["db.internal.example", "app_user", "vigie_prod", "s3cret-pass"]) {
      expect(line).not.toContain(secret);
    }
  });

  it("keeps the logged error on one line", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pool = (getDb() as unknown as { $client: Pool }).$client;

    pool.emit("error", new Error("first line\nsecond   line"));

    expect(logged).toHaveBeenCalledWith("[db] idle connection error: first line second line");
  });
});
