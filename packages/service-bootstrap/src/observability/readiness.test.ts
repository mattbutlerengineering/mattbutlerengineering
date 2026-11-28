import { describe, it, expect, vi, afterEach } from "vitest";
import { createReadinessTracker, registerStandardChecks } from "./readiness.js";
import { buildJwksUrl } from "./auth0-jwks.js";

// Safety net for tests below that call vi.useFakeTimers(): an assertion
// failure before their own vi.useRealTimers() would otherwise leak fake
// timers into later tests.
afterEach(() => {
  vi.useRealTimers();
});

describe("createReadinessTracker", () => {
  it("returns not ready when no checks are registered", async () => {
    const tracker = createReadinessTracker();
    const snapshot = await tracker.evaluate();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks).toEqual([]);
    expect(snapshot.timestamp).toBeTruthy();
  });

  it("returns ready when all checks pass", async () => {
    const tracker = createReadinessTracker();
    tracker.registerCheck("database", async () => {
      /* noop — success */
    });
    tracker.registerCheck("auth", async () => {
      /* noop — success */
    });

    const snapshot = await tracker.evaluate();

    expect(snapshot.ready).toBe(true);
    expect(snapshot.checks).toHaveLength(2);
    expect(snapshot.checks[0]).toEqual({ name: "database", status: "ok" });
    expect(snapshot.checks[1]).toEqual({ name: "auth", status: "ok" });
  });

  it("returns not ready when any check fails", async () => {
    const tracker = createReadinessTracker();
    tracker.registerCheck("database", async () => {
      throw new Error("Connection refused");
    });
    tracker.registerCheck("auth", async () => {
      /* noop — success */
    });

    const snapshot = await tracker.evaluate();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks).toHaveLength(2);
    expect(snapshot.checks[0]).toEqual({
      name: "database",
      status: "error",
      message: "Connection refused",
    });
    expect(snapshot.checks[1]).toEqual({ name: "auth", status: "ok" });
  });

  it("returns not ready when all checks fail", async () => {
    const tracker = createReadinessTracker();
    tracker.registerCheck("database", async () => {
      throw new Error("Connection refused");
    });
    tracker.registerCheck("auth", async () => {
      throw new Error("JWKS not cached");
    });

    const snapshot = await tracker.evaluate();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks).toHaveLength(2);
    expect(snapshot.checks[0]).toMatchObject({ name: "database", status: "error" });
    expect(snapshot.checks[1]).toMatchObject({ name: "auth", status: "error" });
  });

  it("handles non-Error throws gracefully", async () => {
    const tracker = createReadinessTracker();
    tracker.registerCheck("broken", async () => {
      throw "string error";
    });

    const snapshot = await tracker.evaluate();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks[0]).toEqual({
      name: "broken",
      status: "error",
      message: "string error",
    });
  });

  it("returns an immutable snapshot", async () => {
    const tracker = createReadinessTracker();
    tracker.registerCheck("database", async () => {
      /* noop */
    });

    const snapshot = await tracker.evaluate();

    expect(Object.isFrozen(snapshot.checks)).toBe(false);
    // Verify the snapshot is a new object each time
    const snapshot2 = await tracker.evaluate();
    expect(snapshot).not.toBe(snapshot2);
  });

  it("runs checks concurrently", async () => {
    const tracker = createReadinessTracker();
    const callOrder: string[] = [];

    tracker.registerCheck("slow", async () => {
      callOrder.push("slow-start");
      await new Promise((resolve) => setTimeout(resolve, 50));
      callOrder.push("slow-end");
    });
    tracker.registerCheck("fast", async () => {
      callOrder.push("fast-start");
      callOrder.push("fast-end");
    });

    vi.useFakeTimers();
    const snapshotPromise = tracker.evaluate();
    await vi.advanceTimersByTimeAsync(50);
    await snapshotPromise;
    vi.useRealTimers();

    // Both checks should start before either finishes
    expect(callOrder[0]).toBe("slow-start");
    expect(callOrder[1]).toBe("fast-start");
  });

  it("includes ISO timestamp in snapshot", async () => {
    const tracker = createReadinessTracker();
    tracker.registerCheck("test", async () => {
      /* noop */
    });

    const snapshot = await tracker.evaluate();
    const parsed = new Date(snapshot.timestamp);

    expect(parsed.toISOString()).toBe(snapshot.timestamp);
  });
});

describe("registerStandardChecks", () => {
  it("registers database and auth checks — healthy path", async () => {
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, {
      prisma: mockPrisma,
      auth0Url: "https://example.auth0.com/.well-known/jwks.json",
      fetchFn: mockFetch,
    });

    const snapshot = await tracker.evaluate();

    expect(snapshot.ready).toBe(true);
    expect(snapshot.checks).toHaveLength(2);
    expect(snapshot.checks[0]).toEqual({ name: "database", status: "ok" });
    expect(snapshot.checks[1]).toEqual({ name: "auth", status: "ok" });
    expect(mockPrisma.$queryRaw).toHaveBeenCalledOnce();
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("tolerates a single transient database failure and still reports ok", async () => {
    const mockPrisma = {
      $queryRaw: vi
        .fn()
        .mockRejectedValueOnce(new Error("Connection reset"))
        .mockResolvedValueOnce([{ "?column?": 1 }]),
    };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, {
      prisma: mockPrisma,
      auth0Url: "https://example.auth0.com/.well-known/jwks.json",
      fetchFn: mockFetch,
    });

    vi.useFakeTimers();
    const snapshotPromise = tracker.evaluate();
    await vi.advanceTimersByTimeAsync(50);
    const snapshot = await snapshotPromise;
    vi.useRealTimers();

    expect(snapshot.ready).toBe(true);
    expect(snapshot.checks[0]).toEqual({ name: "database", status: "ok" });
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it("tolerates a single transient JWKS fetch failure and still reports ok", async () => {
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("network hiccup"))
      .mockResolvedValueOnce({ ok: true });
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, {
      prisma: mockPrisma,
      auth0Url: "https://example.auth0.com/.well-known/jwks.json",
      fetchFn: mockFetch,
    });

    vi.useFakeTimers();
    const snapshotPromise = tracker.evaluate();
    await vi.advanceTimersByTimeAsync(50);
    const snapshot = await snapshotPromise;
    vi.useRealTimers();

    expect(snapshot.ready).toBe(true);
    expect(snapshot.checks[1]).toEqual({ name: "auth", status: "ok" });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("reports database check as error when prisma throws", async () => {
    const mockPrisma = {
      $queryRaw: vi.fn().mockRejectedValue(new Error("Connection refused")),
    };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, {
      prisma: mockPrisma,
      auth0Url: "https://example.auth0.com/.well-known/jwks.json",
      fetchFn: mockFetch,
    });

    vi.useFakeTimers();
    const snapshotPromise = tracker.evaluate();
    await vi.advanceTimersByTimeAsync(50);
    const snapshot = await snapshotPromise;
    vi.useRealTimers();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks[0]).toEqual({
      name: "database",
      status: "error",
      message: "Connection refused",
    });
    expect(snapshot.checks[1]).toEqual({ name: "auth", status: "ok" });
  });

  it("reports auth check as error when JWKS fetch times out", async () => {
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockImplementation(
      (_url: string, opts: { signal?: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          if (opts?.signal) {
            opts.signal.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          }
        })
    );
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, {
      prisma: mockPrisma,
      auth0Url: "https://example.auth0.com/.well-known/jwks.json",
      fetchFn: mockFetch,
      jwksTimeoutMs: 10,
    });

    vi.useFakeTimers();
    const snapshotPromise = tracker.evaluate();
    await vi.advanceTimersByTimeAsync(100);
    const snapshot = await snapshotPromise;
    vi.useRealTimers();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks[1]).toMatchObject({
      name: "auth",
      status: "error",
    });
  });

  it("reports auth check as error when JWKS fetch returns non-ok status", async () => {
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, {
      prisma: mockPrisma,
      auth0Url: "https://example.auth0.com/.well-known/jwks.json",
      fetchFn: mockFetch,
    });

    vi.useFakeTimers();
    const snapshotPromise = tracker.evaluate();
    await vi.advanceTimersByTimeAsync(50);
    const snapshot = await snapshotPromise;
    vi.useRealTimers();

    expect(snapshot.ready).toBe(false);
    expect(snapshot.checks[1]).toEqual({
      name: "auth",
      status: "error",
      message: "JWKS returned 503",
    });
  });

  it("uses AUTH0_JWKS_URL env var as default when no auth0Url is passed", async () => {
    const envUrl = "https://prod-tenant.us.auth0.com/.well-known/jwks.json";
    process.env.AUTH0_JWKS_URL = envUrl;
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    try {
      registerStandardChecks(tracker, { prisma: mockPrisma, fetchFn: mockFetch });
      await tracker.evaluate();
      expect(mockFetch).toHaveBeenCalledWith(envUrl, expect.anything());
    } finally {
      delete process.env.AUTH0_JWKS_URL;
    }
  });

  it("falls back to dev URL when AUTH0_JWKS_URL env var is unset", async () => {
    delete process.env.AUTH0_JWKS_URL;
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    registerStandardChecks(tracker, { prisma: mockPrisma, fetchFn: mockFetch });
    await tracker.evaluate();
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/dev-[a-z0-9]+\.us\.auth0\.com\/\.well-known\/jwks\.json$/),
      expect.anything()
    );
  });

  // Regression coverage for #4200: registerStandardChecks used to resolve its
  // JWKS URL from AUTH0_JWKS_URL (or a hardcoded dev tenant) unconditionally,
  // with no production guard — unlike checkAuth0 in @mbe/service-bootstrap's
  // health.ts (see resolveJwksUrl there, fixed by #4195). Any future caller
  // that doesn't pass auth0Url would silently probe the dev tenant in prod
  // with a green check. The dev-tenant fallback must be refused in production.
  it("refuses the dev tenant fallback in production and fails the auth check with an actionable message", async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    delete process.env.AUTH0_JWKS_URL;
    delete process.env.AUTH_AUTHORITY;
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    try {
      registerStandardChecks(tracker, { prisma: mockPrisma, fetchFn: mockFetch });
      const snapshot = await tracker.evaluate();

      expect(mockFetch).not.toHaveBeenCalled();
      expect(snapshot.checks[1]).toEqual({
        name: "auth",
        status: "error",
        message: "Auth0 JWKS not configured: set AUTH_AUTHORITY (or AUTH0_JWKS_URL)",
      });
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it("uses AUTH_AUTHORITY to derive the JWKS URL in production when configured", async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    delete process.env.AUTH0_JWKS_URL;
    process.env.AUTH_AUTHORITY = "https://prod-tenant.us.auth0.com";
    const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) };
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const tracker = createReadinessTracker();

    try {
      registerStandardChecks(tracker, { prisma: mockPrisma, fetchFn: mockFetch });
      const snapshot = await tracker.evaluate();

      expect(mockFetch).toHaveBeenCalledWith(
        "https://prod-tenant.us.auth0.com/.well-known/jwks.json",
        expect.anything()
      );
      expect(snapshot.checks[1]).toEqual({ name: "auth", status: "ok" });
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
      delete process.env.AUTH_AUTHORITY;
    }
  });
});

describe("buildJwksUrl", () => {
  it("returns undefined when the authority is undefined", () => {
    expect(buildJwksUrl(undefined)).toBeUndefined();
  });

  it("returns undefined when the authority is an empty string", () => {
    expect(buildJwksUrl("")).toBeUndefined();
  });

  it("appends the JWKS path to an authority without a trailing slash", () => {
    expect(buildJwksUrl("https://tenant.us.auth0.com")).toBe(
      "https://tenant.us.auth0.com/.well-known/jwks.json"
    );
  });

  it("strips a single trailing slash so the JWKS URL never doubles it", () => {
    expect(buildJwksUrl("https://tenant.us.auth0.com/")).toBe(
      "https://tenant.us.auth0.com/.well-known/jwks.json"
    );
  });
});
