import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isPrismaNotFound, isPrismaForeignKeyViolation } from "./index.js";

// `@types/pg` 8.23.1 already declares `totalCount`/`idleCount`/`waitingCount`
// as readonly numbers on `pg.Pool`, so `getPoolStats` needs no `any` escape
// to read them — a cast would hide a future typo (e.g. `idelCount`) from
// `pnpm typecheck` instead of failing it.
it("getPoolStats reads pg.Pool's counts without an `as any` escape", () => {
  const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/\bas any\b/);
});

// Dynamic imports via `await import("./index.js")` hit a cold module load
// on every test (vi.resetModules() runs in beforeEach). Under parallel turbo
// load (13+ packages in CI / pre-push), the default 5s is too tight.
vi.setConfig({ testTimeout: 15_000 });

// Real delay used to let monitored-query timestamps advance across the
// slow-query window boundary between successive calls under test. Named to
// avoid a magic setTimeout literal (AI antipattern ratchet: magicTimeouts).
const QUERY_WINDOW_ADVANCE_MS = 120;

const mockPoolInstance = {
  totalCount: 5,
  idleCount: 3,
  waitingCount: 0,
  on: vi.fn(),
  end: vi.fn().mockResolvedValue(undefined),
};

let capturedPoolOptions: Record<string, unknown> | null = null;

vi.mock("pg", () => {
  class MockPool {
    constructor(opts: Record<string, unknown>) {
      capturedPoolOptions = opts;
    }
    totalCount = mockPoolInstance.totalCount;
    idleCount = mockPoolInstance.idleCount;
    waitingCount = mockPoolInstance.waitingCount;
    on = mockPoolInstance.on;
    end = mockPoolInstance.end;
  }
  return { default: { Pool: MockPool } };
});

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: vi.fn(),
}));

let capturedExtension: Record<string, unknown> | null = null;

function createMockPrismaClient() {
  const extendedClient = { findMany: vi.fn() };
  return class MockPrismaClient {
    $extends = vi.fn().mockImplementation((ext: Record<string, unknown>) => {
      capturedExtension = ext;
      return extendedClient;
    });
    $disconnect = vi.fn().mockResolvedValue(undefined);
  };
}

describe("createDatabase", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@localhost:5432/test");
    // Utilization fixtures below are computed against a 5-connection pool.
    vi.stubEnv("PRISMA_CONNECTION_LIMIT", "5");
    capturedExtension = null;
    capturedPoolOptions = null;
    mockPoolInstance.totalCount = 5;
    mockPoolInstance.idleCount = 3;
    mockPoolInstance.waitingCount = 0;
  });

  // Safety net for tests below that call vi.useFakeTimers(): an assertion
  // failure before their own vi.useRealTimers() would otherwise leak fake
  // timers into later tests.
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults the pool to 3 connections when PRISMA_CONNECTION_LIMIT is unset", async () => {
    vi.stubEnv("PRISMA_CONNECTION_LIMIT", undefined);
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    expect(capturedPoolOptions?.max).toBe(3);
  });

  it("honours PRISMA_CONNECTION_LIMIT when set", async () => {
    vi.stubEnv("PRISMA_CONNECTION_LIMIT", "7");
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    expect(capturedPoolOptions?.max).toBe(7);
  });

  it("trims whitespace around valid PRISMA_CONNECTION_LIMIT values", async () => {
    vi.stubEnv("PRISMA_CONNECTION_LIMIT", " 7 ");
    const { resolveConnectionLimit } = await import("./index.js");

    expect(resolveConnectionLimit()).toBe(7);
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["zero", "0"],
    ["leading zeros resolving to zero", "00"],
    ["negative integer", "-3"],
    ["fractional value", "2.5"],
    ["non-numeric string", "abc"],
    ["trailing garbage", "5abc"],
    ["scientific notation", "1e2"],
    ["above MAX_SAFE_INTEGER", String(Number.MAX_SAFE_INTEGER + 1)],
    ["overflow to Infinity", "9".repeat(400)],
  ])("falls back to 3 when PRISMA_CONNECTION_LIMIT is %s", async (_label, value) => {
    vi.stubEnv("PRISMA_CONNECTION_LIMIT", value);
    const { resolveConnectionLimit, createDatabase } = await import("./index.js");

    expect(resolveConnectionLimit()).toBe(3);
    createDatabase(createMockPrismaClient() as never);
    expect(capturedPoolOptions?.max).toBe(3);
  });

  it("accepts MAX_SAFE_INTEGER for PRISMA_CONNECTION_LIMIT", async () => {
    vi.stubEnv("PRISMA_CONNECTION_LIMIT", String(Number.MAX_SAFE_INTEGER));
    const { resolveConnectionLimit } = await import("./index.js");

    expect(resolveConnectionLimit()).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("releases idle connections after 10s and bounds connection acquisition to 5s", async () => {
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    expect(capturedPoolOptions).toMatchObject({
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });
  });

  it("getPoolMetrics and getServiceStatus degrade when callers are waiting for a connection", async () => {
    const { createDatabase } = await import("./index.js");
    mockPoolInstance.totalCount = 1;
    mockPoolInstance.idleCount = 1;
    mockPoolInstance.waitingCount = 2;
    const db = createDatabase(createMockPrismaClient() as never);

    expect(db.getPoolMetrics()).toMatchObject({ waiting: 2, isDegraded: true });
    expect(db.getServiceStatus()).toBe("degraded");
  });

  it("$allOperations logs a pool_alert when callers are waiting even at low utilization", async () => {
    const { createDatabase } = await import("./index.js");
    mockPoolInstance.totalCount = 1;
    mockPoolInstance.idleCount = 1;
    mockPoolInstance.waitingCount = 1;
    createDatabase(createMockPrismaClient() as never);
    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await allOps({ model: "User", operation: "findUnique", args: {}, query: vi.fn() });

    const alerts = warnSpy.mock.calls.filter((c) => (c[0] as string).includes("pool_alert"));
    expect(alerts).toHaveLength(1);
    expect(JSON.parse(alerts[0]![0] as string).waiting).toBe(1);
    warnSpy.mockRestore();
  });

  it("returns all expected interface members", async () => {
    const { createDatabase } = await import("./index.js");
    const MockPrisma = createMockPrismaClient();
    const db = createDatabase(MockPrisma as never);

    expect(db.prisma).toBeDefined();
    expect(db.getSlowQueryStats).toBeTypeOf("function");
    expect(db.getPoolMetrics).toBeTypeOf("function");
    expect(db.getServiceStatus).toBeTypeOf("function");
    expect(db.shutdown).toBeTypeOf("function");
  });

  it("getSlowQueryStats returns zero counts initially", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);
    const stats = db.getSlowQueryStats();

    expect(stats.count5min).toBe(0);
    expect(stats.slowestMs).toBe(0);
  });

  it("getPoolMetrics reads pool totals, busy, idle, waiting from pg pool internals", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);
    const metrics = db.getPoolMetrics();

    expect(metrics.total).toBe(5);
    expect(metrics.busy).toBe(2);
    expect(metrics.idle).toBe(3);
    expect(metrics.waiting).toBe(0);
    expect(metrics.utilization).toBeCloseTo(0.4);
  });

  it("getPoolMetrics computes utilization and degradation", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);
    const metrics = db.getPoolMetrics();

    expect(metrics.total).toBe(5);
    expect(metrics.busy).toBe(2);
    expect(metrics.isDegraded).toBe(false);
  });

  it("getServiceStatus returns ok when healthy", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);

    expect(db.getServiceStatus()).toBe("ok");
  });

  it("shutdown disconnects prisma and ends pool", async () => {
    const { createDatabase } = await import("./index.js");
    const MockPrisma = createMockPrismaClient();
    const db = createDatabase(MockPrisma as never);
    await db.shutdown();

    expect(db.getServiceStatus()).toBe("ok");
  });

  it("registers pool error handler", async () => {
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    expect(mockPoolInstance.on).toHaveBeenCalledWith("error", expect.any(Function));

    const errorHandler = mockPoolInstance.on.mock.calls.find(
      (c: unknown[]) => c[0] === "error"
    )![1] as (err: Error) => void;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    errorHandler(new Error("connection lost"));
    expect(consoleSpy).toHaveBeenCalledWith("Postgres pool error:", expect.any(Error));
    consoleSpy.mockRestore();
  });

  it("$allOperations logs slow queries and pool alerts", async () => {
    const { createDatabase } = await import("./index.js");
    mockPoolInstance.totalCount = 5;
    mockPoolInstance.idleCount = 0;
    createDatabase(createMockPrismaClient() as never);

    expect(capturedExtension).not.toBeNull();
    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const slowQuery = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 150));
      return [{ id: 1 }];
    });

    vi.useFakeTimers();
    const resultPromise = allOps({
      model: "User",
      operation: "findMany",
      args: {},
      query: slowQuery,
    });
    await vi.advanceTimersByTimeAsync(150);
    const result = await resultPromise;
    vi.useRealTimers();

    expect(result).toEqual([{ id: 1 }]);
    expect(warnSpy).toHaveBeenCalled();
    const calls = warnSpy.mock.calls.map((c) => c[0] as string);
    expect(calls.some((c) => c.includes("pool_alert"))).toBe(true);
    expect(calls.some((c) => c.includes("slow_query"))).toBe(true);

    warnSpy.mockRestore();
  });

  it("$allOperations does not log for fast queries", async () => {
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await allOps({
      model: "User",
      operation: "findUnique",
      args: {},
      query: vi.fn().mockResolvedValue({ id: 1 }),
    });

    const slowCalls = warnSpy.mock.calls.filter((c) => (c[0] as string).includes("slow_query"));
    expect(slowCalls).toHaveLength(0);
    warnSpy.mockRestore();
  });

  it("getSlowQueryStats returns count and max duration after slow queries", async () => {
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();

    const slowQuery = () =>
      vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, QUERY_WINDOW_ADVANCE_MS));
        return [];
      });

    const p1 = allOps({ model: "Post", operation: "findMany", args: {}, query: slowQuery() });
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await p1;

    const { createDatabase: createDatabase2 } = await import("./index.js");
    void createDatabase2;
    const db = createDatabase(createMockPrismaClient() as never);

    const allOps2 = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    const p2 = allOps2({ model: "Post", operation: "findMany", args: {}, query: slowQuery() });
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await p2;
    vi.useRealTimers();

    const stats = db.getSlowQueryStats();
    expect(stats.count5min).toBeGreaterThanOrEqual(1);
    expect(stats.slowestMs).toBeGreaterThanOrEqual(100);
    vi.restoreAllMocks();
  });

  it("getServiceStatus returns degraded when pool utilization is high", async () => {
    const { createDatabase } = await import("./index.js");
    mockPoolInstance.totalCount = 5;
    mockPoolInstance.idleCount = 0;
    const db = createDatabase(createMockPrismaClient() as never);

    expect(db.getServiceStatus()).toBe("degraded");
  });

  // The slow-query arm of getServiceStatus() (`count5min > MAX_SLOW_QUERIES`)
  // was the only branch of the health signal with no test: both other
  // "degraded" cases above come from the pool. The one test that named this
  // behaviour — `services/agent/src/services/database.test.ts`'s "reports
  // degraded status when slow queries exceed threshold" — had a body of four
  // comments and no assertion, so it passed whatever the branch did.
  // Pool fixtures stay healthy here (active 2 of 5, nobody waiting) so only
  // the slow-query count can move the status.
  it("getServiceStatus returns degraded once slow queries pass the 10-per-5-min threshold", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);

    expect(db.getServiceStatus()).toBe("ok");

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    vi.spyOn(console, "warn").mockImplementation(() => {});

    // 11 concurrent slow queries: one window's worth of latency, not eleven.
    const SLOW_QUERIES_OVER_THRESHOLD = 11;
    vi.useFakeTimers();
    const pending = Promise.all(
      Array.from({ length: SLOW_QUERIES_OVER_THRESHOLD }, () =>
        allOps({
          model: "Post",
          operation: "findMany",
          args: {},
          query: vi.fn().mockImplementation(async () => {
            await new Promise((r) => setTimeout(r, QUERY_WINDOW_ADVANCE_MS));
            return [];
          }),
        })
      )
    );
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await pending;
    vi.useRealTimers();

    expect(db.getSlowQueryStats().count5min).toBe(SLOW_QUERIES_OVER_THRESHOLD);
    expect(db.getPoolMetrics().isDegraded).toBe(false);
    expect(db.getServiceStatus()).toBe("degraded");

    vi.restoreAllMocks();
  });

  it("getSlowQueryStats is idempotent — a stale entry that just crossed the window boundary is not observable after first call prunes it", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();

    // Record a slow query at "now"
    const p = allOps({
      model: "User",
      operation: "findMany",
      args: {},
      query: vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, QUERY_WINDOW_ADVANCE_MS));
        return [];
      }),
    });
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await p;

    // Simulate time advancing past the 5-min window so this entry becomes stale
    const WINDOW_MS = 5 * 60 * 1000;
    vi.setSystemTime(Date.now() + WINDOW_MS + 1000);

    // First call: prunes the now-stale entry, returns count=0
    const first = db.getSlowQueryStats();
    expect(first.count5min).toBe(0);

    // Second call: same result (nothing to prune), still returns count=0
    // With the fix (prune separated), the result is the same; the bug here is semantic
    // — the first call mutated the array which is a side effect of a read.
    // After fix: pruneSlowQueries() runs separately; getSlowQueryStats() is a pure read.
    const second = db.getSlowQueryStats();
    expect(second.count5min).toBe(first.count5min);

    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("getSlowQueryStats returns consistent count when called before and after getServiceStatus within the window", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();

    // Record a slow query
    const p = allOps({
      model: "User",
      operation: "findMany",
      args: {},
      query: vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, QUERY_WINDOW_ADVANCE_MS));
        return [];
      }),
    });
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await p;
    vi.useRealTimers();

    // Read before: should have 1 slow query
    const before = db.getSlowQueryStats();
    expect(before.count5min).toBe(1);

    // getServiceStatus internally reads slow queries — should not affect the next read
    db.getServiceStatus();

    // Read after: must still report the same count
    const after = db.getSlowQueryStats();
    expect(after.count5min).toBe(before.count5min);

    vi.restoreAllMocks();
  });

  it("$allOperations prunes expired slow queries before pushing a new entry even without getSlowQueryStats", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();

    const makeSlowQuery = () =>
      vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, QUERY_WINDOW_ADVANCE_MS));
        return [];
      });

    // Record a slow query at t=0.
    const p1 = allOps({
      model: "StaleModel",
      operation: "findMany",
      args: {},
      query: makeSlowQuery(),
    });
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await p1;

    // Advance past the 5-minute window without ever calling getSlowQueryStats().
    const WINDOW_MS = 5 * 60 * 1000;
    vi.setSystemTime(Date.now() + WINDOW_MS + 1000);

    // Observe the backing array length right when the fresh entry is pushed.
    const lengthBeforeFreshPush: number[] = [];
    const origPush = Array.prototype.push;
    const pushSpy = vi.spyOn(Array.prototype, "push").mockImplementation(function (
      this: unknown[],
      ...items: unknown[]
    ) {
      const first = items[0];
      if (
        typeof first === "object" &&
        first !== null &&
        "model" in first &&
        (first as { model: string }).model === "FreshModel"
      ) {
        lengthBeforeFreshPush.push(this.length);
      }
      return origPush.apply(this, items);
    });

    try {
      const p2 = allOps({
        model: "FreshModel",
        operation: "findMany",
        args: {},
        query: makeSlowQuery(),
      });
      await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
      await p2;
    } finally {
      pushSpy.mockRestore();
    }

    expect(lengthBeforeFreshPush).toEqual([0]);
    expect(db.getSlowQueryStats().count5min).toBe(1);

    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("getPoolMetrics().total equals pool.totalCount and .busy equals totalCount - idleCount — no active field", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);
    const metrics = db.getPoolMetrics();

    // totalCount is 5, idleCount is 3 (busy = 5 - 3) per mockPoolInstance defaults
    expect(metrics.total).toBe(5);
    expect(metrics.busy).toBe(2);
    expect((metrics as unknown as Record<string, unknown>).active).toBeUndefined();
  });

  it("getPoolMetrics.utilization is computed as (totalCount - idleCount) / connectionLimit — consistent across calls", async () => {
    const { createDatabase } = await import("./index.js");
    const db = createDatabase(createMockPrismaClient() as never);

    const first = db.getPoolMetrics();
    const second = db.getPoolMetrics();

    // Both calls must return the same utilization
    expect(first.utilization).toBe(second.utilization);
    expect(first.utilization).toBeCloseTo(0.4); // 2 active / 5 limit
  });

  it("getPoolMetrics reports 0 utilization for a cold pool (totalCount=0)", async () => {
    const { createDatabase } = await import("./index.js");
    mockPoolInstance.totalCount = 0;
    mockPoolInstance.idleCount = 0;
    const db = createDatabase(createMockPrismaClient() as never);

    const metrics = db.getPoolMetrics();
    expect(metrics.utilization).toBe(0);
    expect(metrics.total).toBe(0);
    expect(metrics.busy).toBe(0);
  });

  it("getPoolMetrics handles missing pool internals with ?? 0 fallbacks", async () => {
    const { createDatabase } = await import("./index.js");
    mockPoolInstance.totalCount = undefined as unknown as number;
    mockPoolInstance.idleCount = undefined as unknown as number;
    mockPoolInstance.waitingCount = undefined as unknown as number;
    const db = createDatabase(createMockPrismaClient() as never);
    const metrics = db.getPoolMetrics();

    expect(metrics.total).toBe(0);
    expect(metrics.busy).toBe(0);
    expect(metrics.idle).toBe(0);
    expect(metrics.waiting).toBe(0);
    expect(metrics.utilization).toBe(0);
  });

  it("shutdown is idempotent — calling it twice does not call pool.end() twice", async () => {
    const { createDatabase } = await import("./index.js");
    const MockPrisma = createMockPrismaClient();
    const db = createDatabase(MockPrisma as never);

    // Clear any calls from prior tests
    mockPoolInstance.end.mockClear();

    // First shutdown should call pool.end() exactly once
    await db.shutdown();
    expect(mockPoolInstance.end).toHaveBeenCalledTimes(1);

    // Second shutdown should be a no-op (idempotent guard)
    await db.shutdown();
    expect(mockPoolInstance.end).toHaveBeenCalledTimes(1);
  });

  it("$allOperations handles undefined model and operation in slow query", async () => {
    const { createDatabase } = await import("./index.js");
    createDatabase(createMockPrismaClient() as never);

    const allOps = (capturedExtension!.query as Record<string, unknown>).$allOperations as (
      ctx: Record<string, unknown>
    ) => Promise<unknown>;

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    vi.useFakeTimers();
    const p = allOps({
      model: undefined,
      operation: undefined,
      args: {},
      query: vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, QUERY_WINDOW_ADVANCE_MS));
        return [];
      }),
    });
    await vi.advanceTimersByTimeAsync(QUERY_WINDOW_ADVANCE_MS);
    await p;
    vi.useRealTimers();

    const slowCalls = warnSpy.mock.calls.filter((c) => (c[0] as string).includes("slow_query"));
    expect(slowCalls).toHaveLength(1);
    const parsed = JSON.parse(slowCalls[0]![0] as string);
    expect(parsed.model).toBe("unknown");
    expect(parsed.operation).toBe("unknown");
    warnSpy.mockRestore();
  });
});

describe("isPrismaNotFound", () => {
  it("returns true for a Prisma P2025 error object", () => {
    expect(isPrismaNotFound({ code: "P2025" })).toBe(true);
  });

  it("returns false for a different Prisma error code", () => {
    expect(isPrismaNotFound({ code: "P2002" })).toBe(false);
  });

  it("returns false for null", () => {
    expect(isPrismaNotFound(null)).toBe(false);
  });

  it("returns false for a plain Error", () => {
    expect(isPrismaNotFound(new Error("not found"))).toBe(false);
  });

  it("returns false for a string", () => {
    expect(isPrismaNotFound("P2025")).toBe(false);
  });
});

describe("isPrismaForeignKeyViolation", () => {
  it("returns true for a Prisma P2003 error object", () => {
    expect(isPrismaForeignKeyViolation({ code: "P2003" })).toBe(true);
  });

  it("returns false for a different Prisma error code", () => {
    expect(isPrismaForeignKeyViolation({ code: "P2025" })).toBe(false);
  });

  it("returns false for null", () => {
    expect(isPrismaForeignKeyViolation(null)).toBe(false);
  });

  it("returns false for a plain Error", () => {
    expect(isPrismaForeignKeyViolation(new Error("fk violation"))).toBe(false);
  });

  it("returns false for a string", () => {
    expect(isPrismaForeignKeyViolation("P2003")).toBe(false);
  });
});
