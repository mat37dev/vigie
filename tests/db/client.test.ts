import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POOL_IDLE_MS, POOL_MAX, closeDb, getDb } from "@/db/client";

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

const REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

/** The shared pool, with connections that open at once and lead nowhere. */
function fakePool(): Pool {
  const pool = (getDb() as unknown as { $client: Pool }).$client;
  class FakeClient extends EventEmitter {
    _queryable = true;
    connect(done: (error?: Error) => void) {
      setImmediate(done);
    }
    end(done?: () => void) {
      setImmediate(() => done?.());
    }
    ref() {}
    unref() {}
  }
  (pool as unknown as { Client: unknown }).Client = FakeClient;
  return pool;
}

describe("the pool", () => {
  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT];
  });

  it("has an explicit size and idle timeout", () => {
    const pool = (getDb() as unknown as { $client: Pool }).$client;

    expect(pool.options.max).toBe(POOL_MAX);
    expect(pool.options.idleTimeoutMillis).toBe(POOL_IDLE_MS);
  });

  it("opens at most its size and serves the requests that wait", async () => {
    const pool = fakePool();
    let open = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: POOL_MAX * 3 }, async () => {
        const client = await pool.connect();
        most = Math.max(most, ++open);
        await new Promise((resolve) => setImmediate(resolve));
        open -= 1;
        client.release();
      }),
    );

    expect(most).toBe(POOL_MAX);
    expect(pool.totalCount).toBe(POOL_MAX);
    expect(pool.waitingCount).toBe(0);
  });

  it("keeps a Vercel function awake until its idle connections are closed", async () => {
    vi.stubEnv("VERCEL_URL", "vigie.example");
    vi.stubEnv("VERCEL_REGION", "fra1");
    const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
    (globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT] = { get: () => ({ waitUntil }) };
    const pool = fakePool();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      (await pool.connect()).release();
      expect(waitUntil).toHaveBeenCalledTimes(1);
      expect(pool.idleCount).toBe(1);

      await vi.advanceTimersByTimeAsync(POOL_IDLE_MS + 1_000);
      await waitUntil.mock.calls[0][0];

      expect(pool.totalCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nothing of the host outside of Vercel", async () => {
    vi.stubEnv("VERCEL_URL", undefined);
    vi.stubEnv("VERCEL_REGION", undefined);
    const waitUntil = vi.fn();
    (globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT] = { get: () => ({ waitUntil }) };
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = fakePool();

    (await pool.connect()).release();

    expect(waitUntil).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
  });
});
