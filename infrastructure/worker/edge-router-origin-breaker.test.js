/**
 * Circuit breaker + error rendering for origin-proxied routes, exercised
 * through the edge router (the only production caller).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import edgeRouter from "./edge-router.js";

const PROBLEM_JSON = "application/problem+json";
const RESERVATIONS_PATH = "/api/v1/venues";
const USERS_PATH = "/api/v1/users";

function createStatefulKv() {
  const store = new Map();
  return {
    store,
    get: vi.fn(async (key, type) => {
      const raw = store.get(key);
      if (raw === undefined) return null;
      return type === "json" ? JSON.parse(raw) : raw;
    }),
    put: vi.fn(async (key, value) => {
      store.set(key, value);
    }),
  };
}

function createEnv() {
  const rateLimit = { limit: vi.fn(async () => ({ success: true })) };
  return {
    API_ORIGIN: "https://api.mattbutlerengineering.com",
    HEALTH_STATE: createStatefulKv(),
    ANALYTICS: { writeDataPoint: vi.fn() },
    MARKETING: { fetch: vi.fn(async () => new Response("<html></html>")) },
    RATE_LIMIT_API: rateLimit,
    RATE_LIMIT_PUBLIC: rateLimit,
    RATE_LIMIT_HEALTH_SYSTEM: rateLimit,
    RATE_LIMIT_CSP_REPORT: rateLimit,
  };
}

let env;
const originalFetch = globalThis.fetch;

function get(path) {
  return edgeRouter.fetch(new Request(`https://mattbutlerengineering.com${path}`), env);
}

function problemResponse(status) {
  return new Response(JSON.stringify({ type: "about:blank", title: "Boom", status }), {
    status,
    headers: { "Content-Type": PROBLEM_JSON },
  });
}

describe("origin proxy circuit breaker", () => {
  beforeEach(() => {
    env = createEnv();
    globalThis.fetch = vi.fn(async () => problemResponse(500));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
  });

  it("opens after 3 origin 5xx and answers the 4th without calling the origin", async () => {
    for (let i = 0; i < 3; i++) await get(RESERVATIONS_PATH);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);

    const response = await get(RESERVATIONS_PATH);
    expect(response.status).toBe(503);
    expect(response.headers.get("Content-Type")).toContain(PROBLEM_JSON);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  it("isolates circuits per service: users 5xx does not open reservations", async () => {
    for (let i = 0; i < 3; i++) await get(USERS_PATH);
    globalThis.fetch.mockClear();
    globalThis.fetch.mockImplementation(async () => new Response("{}", { status: 200 }));

    const response = await get(RESERVATIONS_PATH);
    expect(response.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    const usersResponse = await get(USERS_PATH);
    expect(usersResponse.status).toBe(503);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the service's problem+json body on an /api origin 5xx", async () => {
    const response = await get(RESERVATIONS_PATH);
    expect(response.status).toBe(500);
    expect(response.headers.get("Content-Type")).toContain(PROBLEM_JSON);
    expect((await response.json()).title).toBe("Boom");
  });

  it("synthesizes problem+json when an /api origin 5xx is not problem+json", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response("<html>bad gateway</html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        })
    );
    const response = await get(RESERVATIONS_PATH);
    expect(response.status).toBe(502);
    expect(response.headers.get("Content-Type")).toContain(PROBLEM_JSON);
    expect((await response.json()).title).toBeTruthy();
  });

  it("returns problem+json 503 for /public when the origin is unreachable", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => {
      throw new Error("connect refused");
    });
    const response = await get("/public/v1/venues/x");
    expect(response.status).toBe(503);
    expect(response.headers.get("Content-Type")).toContain(PROBLEM_JSON);
    expect(errorSpy).toHaveBeenCalledWith("API proxy error:", "connect refused");
    errorSpy.mockRestore();
  });

  it("allows a probe after the open window and closes on success", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    for (let i = 0; i < 3; i++) await get(RESERVATIONS_PATH);
    expect((await get(RESERVATIONS_PATH)).status).toBe(503);

    vi.setSystemTime(new Date("2026-01-01T00:00:31Z"));
    globalThis.fetch.mockImplementation(async () => new Response("{}", { status: 200 }));
    expect((await get(RESERVATIONS_PATH)).status).toBe(200);
    expect((await get(RESERVATIONS_PATH)).status).toBe(200);
  });

  it("fails open when KV writes fail across all proxy transitions", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const putError = async () => {
        throw new Error("KV PUT limit exceeded (10048)");
      };

      // 1. Origin 5xx write failure still returns the service's problem+json 500
      env.HEALTH_STATE.put.mockImplementation(putError);
      const fiveXx = await get(RESERVATIONS_PATH);
      expect(fiveXx.status).toBe(500);
      expect(fiveXx.headers.get("Content-Type")).toContain(PROBLEM_JSON);
      expect((await fiveXx.json()).title).toBe("Boom");

      // 2. Origin fetch error write failure still returns problem+json 503
      globalThis.fetch.mockImplementation(async () => {
        throw new Error("connect refused");
      });
      const unreachable = await get(RESERVATIONS_PATH);
      expect(unreachable.status).toBe(503);
      expect((await unreachable.json()).title).toBe("Service unreachable");

      // 3. Half-open transition write failure still probes and returns 200 OK
      env.HEALTH_STATE.store.set(
        "circuit-breaker:reservations",
        JSON.stringify({
          state: "open",
          failures: 3,
          lastFailure: Date.now(),
          openedAt: Date.now(),
        })
      );
      vi.setSystemTime(new Date("2026-01-01T00:00:31Z"));
      globalThis.fetch.mockImplementation(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
      );
      const halfOpenOk = await get(RESERVATIONS_PATH);
      expect(halfOpenOk.status).toBe(200);
      expect(await halfOpenOk.json()).toEqual({ ok: true });

      // 4. Recovery reset write failure on closed-with-failures still returns 200 OK
      env.HEALTH_STATE.store.set(
        "circuit-breaker:reservations",
        JSON.stringify({
          state: "closed",
          failures: 2,
          lastFailure: Date.now(),
          openedAt: null,
        })
      );
      const recoveryOk = await get(RESERVATIONS_PATH);
      expect(recoveryOk.status).toBe(200);
      expect(await recoveryOk.json()).toEqual({ ok: true });
    } finally {
      errSpy.mockRestore();
    }
  });

  it("records analytics for origin 5xx, unreachable 503, and circuit-breaker-open 503 responses", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // 1. Origin 500 problem+json
      const res500 = await get(RESERVATIONS_PATH);
      expect(res500.status).toBe(500);
      expect(env.ANALYTICS.writeDataPoint).toHaveBeenLastCalledWith(
        expect.objectContaining({
          blobs: expect.arrayContaining(["api"]),
          doubles: expect.arrayContaining([500]),
        })
      );

      // 2. Origin non-problem 502
      globalThis.fetch = vi.fn(
        async () =>
          new Response("<html>bad gateway</html>", {
            status: 502,
            headers: { "Content-Type": "text/html" },
          })
      );
      const res502 = await get(RESERVATIONS_PATH);
      expect(res502.status).toBe(502);
      expect(env.ANALYTICS.writeDataPoint).toHaveBeenLastCalledWith(
        expect.objectContaining({
          blobs: expect.arrayContaining(["api"]),
          doubles: expect.arrayContaining([502]),
        })
      );

      // 3. Unreachable origin (fetch throws -> 503, opens circuit on 3rd failure)
      globalThis.fetch = vi.fn(async () => {
        throw new Error("connect refused");
      });
      const resUnreachable = await get(RESERVATIONS_PATH);
      expect(resUnreachable.status).toBe(503);
      expect(env.ANALYTICS.writeDataPoint).toHaveBeenLastCalledWith(
        expect.objectContaining({
          blobs: expect.arrayContaining(["api"]),
          doubles: expect.arrayContaining([503]),
        })
      );

      // 4. Circuit breaker open fast-fail -> 503 (no upstream fetch)
      const callsBefore = env.ANALYTICS.writeDataPoint.mock.calls.length;
      const fetchCallsBefore = globalThis.fetch.mock.calls.length;
      const resOpen = await get(RESERVATIONS_PATH);
      expect(resOpen.status).toBe(503);
      expect(globalThis.fetch).toHaveBeenCalledTimes(fetchCallsBefore);
      expect(env.ANALYTICS.writeDataPoint).toHaveBeenCalledTimes(callsBefore + 1);
      expect(env.ANALYTICS.writeDataPoint.mock.calls[callsBefore][0].blobs[0]).toBe("api");
      expect(env.ANALYTICS.writeDataPoint.mock.calls[callsBefore][0].doubles[0]).toBe(503);
    } finally {
      errSpy.mockRestore();
    }
  });
});
