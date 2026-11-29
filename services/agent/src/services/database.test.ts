/* eslint-disable */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock pg.Pool
const mockPool = {
  on: vi.fn(),
  totalCount: 0,
  activeCount: 0,
  waitingCount: 0,
  idleCount: 0,
  end: vi.fn().mockResolvedValue(undefined),
};

vi.mock("pg", () => {
  return {
    default: {
      Pool: function () {
        return mockPool;
      },
    },
  };
});

// Mock PrismaClient and its $extends method
const mockQuery = vi.fn().mockResolvedValue({ id: 1 });
const mockExtends = vi.fn((extension) => {
  // Return an object that looks like prisma but calls our extension when methods are called
  return {
    session: {
      findUnique: async (args: unknown) => {
        // This is a simplified version of what Prisma does
        // It should call the extension's query handler
        if (extension.query?.$allOperations) {
          return extension.query.$allOperations({
            model: "Session",
            operation: "findUnique",
            args,
            query: mockQuery,
          });
        }
        return mockQuery(args);
      },
    },
    $disconnect: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("../generated/prisma/index.js", () => {
  return {
    PrismaClient: function () {
      return {
        $extends: mockExtends,
        $disconnect: vi.fn().mockResolvedValue(undefined),
      };
    },
  };
});

vi.mock("@prisma/adapter-pg", () => {
  return {
    PrismaPg: function () {
      return {};
    },
  };
});

const { db, prisma } = await import("./database.js");
const { getSlowQueryStats, getPoolMetrics, getServiceStatus } = db;

describe("Database Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset pool stats
    (mockPool as unknown as any).activeCount = 0;
    (mockPool as unknown as any).totalCount = 0;
  });

  // Safety net: an assertion failure inside the fake-timers test below would
  // otherwise leak fake timers into later tests (packages/database/src/index.test.ts
  // carries the same guard).
  afterEach(() => {
    vi.useRealTimers();
  });

  it("calculates slow query stats correctly", () => {
    const stats = getSlowQueryStats();
    expect(stats).toHaveProperty("count5min");
    expect(stats).toHaveProperty("slowestMs");
  });

  it("reports pool metrics", () => {
    const metrics = getPoolMetrics();
    expect(metrics).toHaveProperty("total");
    expect(metrics).toHaveProperty("busy");
    expect(metrics).toHaveProperty("isDegraded");
    expect(metrics).toHaveProperty("utilization");
  });

  it("reports service status as ok by default", () => {
    expect(getServiceStatus()).toBe("ok");
  });

  it("triggers prisma extension hook and records slow queries", async () => {
    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Simulate a slow query by making mockQuery take some time. Fake timers
    // (same pattern as packages/database/src/index.test.ts) avoid a real
    // 150ms wait on every run without changing what's under test — the
    // duration is measured via Date.now(), which advances with the fake clock.
    mockQuery.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { id: 1 };
    });

    vi.useFakeTimers();
    const resultPromise = prisma.session.findUnique({ where: { id: "1" } });
    await vi.advanceTimersByTimeAsync(150);
    await resultPromise;
    vi.useRealTimers();

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("slow_query"));

    const stats = getSlowQueryStats();
    expect(stats.count5min).toBeGreaterThan(0);
    expect(stats.slowestMs).toBeGreaterThan(100);

    consoleSpy.mockRestore();
  });

  it("warns when pool utilization is high", async () => {
    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Set pool utilization high (4/5 = 0.8)
    (mockPool as unknown as any).activeCount = 4;
    (mockPool as unknown as any).totalCount = 5;

    await prisma.session.findUnique({ where: { id: "1" } });

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("pool_alert"));
    expect(getPoolMetrics().isDegraded).toBe(true);
    expect(getServiceStatus()).toBe("degraded");

    consoleSpy.mockRestore();
  });

  // The slow-query threshold arm of getServiceStatus() is covered where
  // createDatabase owns it — packages/database/src/index.test.ts, "returns
  // degraded once slow queries pass the 10-per-5-min threshold". The
  // assertion-free placeholder that used to sit here could not reach the
  // slow-query store through this service's mocks, so it tested nothing.
});
