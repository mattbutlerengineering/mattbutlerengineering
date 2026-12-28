/**
 * In-memory caching of the two per-request KV reads (#14055), exercised
 * through the edge router: how many KV gets reach the namespace, and when a
 * change becomes visible.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import edgeRouter from "./edge-router.js";
import { createKvMemoryCache } from "./kv-memory-cache.js";

const CSP_KEY = "security/csp";
const BREAKER_KEY = "circuit-breaker:reservations";
const API_PATH = "/api/v1/venues";
const START = new Date("2026-01-01T00:00:00Z").getTime();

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
  };
}

let env;
const originalFetch = globalThis.fetch;

function get(path) {
  return edgeRouter.fetch(new Request(`https://mattbutlerengineering.com${path}`), env);
}

function readsOf(key) {
  return env.HEALTH_STATE.get.mock.calls.filter(([read]) => read === key).length;
}

function at(seconds) {
  vi.setSystemTime(START + seconds * 1000);
}

function setCsp(imgOrigin) {
  env.HEALTH_STATE.store.set(CSP_KEY, JSON.stringify({ "img-src": `'self' ${imgOrigin}` }));
}

async function cspOf(path = "/") {
  return (await get(path)).headers.get("Content-Security-Policy");
}

const openState = () =>
  JSON.stringify({ state: "open", failures: 3, lastFailure: Date.now(), openedAt: Date.now() });

beforeEach(() => {
  vi.useFakeTimers();
  at(0);
  env = createEnv();
  globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 }));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
});

describe("createKvMemoryCache with a read in flight", () => {
  function deferred() {
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  it.each([
    ["a newer set()", (cache, kv) => cache.set(kv, "key", "newer"), "newer"],
    ["a delete()", (cache, kv) => cache.delete(kv, "key"), "reloaded"],
  ])("does not overwrite %s", async (_change, apply, expected) => {
    const cache = createKvMemoryCache(1000);
    const kv = {};
    const load = deferred();
    const inFlight = cache.read(kv, "key", () => load.promise);
    apply(cache, kv);
    load.resolve("older");
    await inFlight;

    expect(await cache.read(kv, "key", async () => "reloaded")).toBe(expected);
  });
});

describe("security/csp memory cache", () => {
  it("reads KV once for repeated requests, including when the key is absent", async () => {
    for (let i = 0; i < 5; i++) await get("/");
    expect(readsOf(CSP_KEY)).toBe(1);
  });

  it("applies a rollback once the 60s expiry passes, not before", async () => {
    setCsp("https://bad.example.com");
    expect(await cspOf()).toContain("https://bad.example.com");

    env.HEALTH_STATE.store.delete(CSP_KEY);
    at(59);
    expect(await cspOf()).toContain("https://bad.example.com");
    at(60);
    expect(await cspOf()).not.toContain("https://bad.example.com");
    expect(readsOf(CSP_KEY)).toBe(2);
  });

  it("does not cache a failed read", async () => {
    setCsp("https://images.example.com");
    env.HEALTH_STATE.get.mockImplementationOnce(async () => {
      throw new Error("KV GET limit exceeded");
    });
    expect(await cspOf()).not.toContain("https://images.example.com");
    expect(await cspOf()).toContain("https://images.example.com");
  });
});

describe("circuit breaker memory cache", () => {
  it("reads KV once for repeated healthy API requests", async () => {
    for (let i = 0; i < 5; i++) await get(API_PATH);
    expect(readsOf(BREAKER_KEY)).toBe(1);
  });

  it("sees a trip written elsewhere once the 10s expiry passes, not before", async () => {
    await get(API_PATH);
    env.HEALTH_STATE.store.set(BREAKER_KEY, openState());

    at(9);
    expect((await get(API_PATH)).status).toBe(200);
    at(10);
    expect((await get(API_PATH)).status).toBe(503);
  });

  it("applies its own trip to the very next request", async () => {
    globalThis.fetch.mockImplementation(async () => new Response("", { status: 500 }));
    for (let i = 0; i < 3; i++) await get(API_PATH);

    expect((await get(API_PATH)).status).toBe(503);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  it("counts a failure on the stored state, not on a stale cached one", async () => {
    await get(API_PATH);
    env.HEALTH_STATE.store.set(
      BREAKER_KEY,
      JSON.stringify({ state: "closed", failures: 2, lastFailure: START, openedAt: null })
    );
    globalThis.fetch.mockImplementation(async () => new Response("", { status: 500 }));
    await get(API_PATH);

    expect(JSON.parse(env.HEALTH_STATE.store.get(BREAKER_KEY))).toMatchObject({
      state: "open",
      failures: 3,
    });
  });

  it("does not erase a trip written elsewhere when resetting after a success", async () => {
    globalThis.fetch.mockImplementationOnce(async () => new Response("", { status: 500 }));
    await get(API_PATH);
    const trip = openState();
    env.HEALTH_STATE.store.set(BREAKER_KEY, trip);

    expect((await get(API_PATH)).status).toBe(200);
    expect(env.HEALTH_STATE.store.get(BREAKER_KEY)).toBe(trip);
  });

  it("does not reset after a success when the state cannot be re-read", async () => {
    globalThis.fetch.mockImplementationOnce(async () => new Response("", { status: 500 }));
    await get(API_PATH);
    env.HEALTH_STATE.get.mockImplementation(async () => {
      throw new Error("KV GET limit exceeded");
    });
    env.HEALTH_STATE.put.mockClear();

    expect((await get(API_PATH)).status).toBe(200);
    expect(env.HEALTH_STATE.put).not.toHaveBeenCalled();
  });

  it("does not half-open a cached trip that has been renewed elsewhere", async () => {
    env.HEALTH_STATE.store.set(
      BREAKER_KEY,
      JSON.stringify({ state: "open", failures: 3, lastFailure: START, openedAt: START - 25_000 })
    );
    await get(API_PATH);
    at(6);
    const renewed = openState();
    env.HEALTH_STATE.store.set(BREAKER_KEY, renewed);

    expect((await get(API_PATH)).status).toBe(503);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(env.HEALTH_STATE.store.get(BREAKER_KEY)).toBe(renewed);
  });

  it("counts a failure on the state in hand when the re-read fails", async () => {
    globalThis.fetch.mockImplementation(async () => new Response("", { status: 500 }));
    for (let i = 0; i < 2; i++) await get(API_PATH);
    env.HEALTH_STATE.get.mockImplementation(async () => {
      throw new Error("KV GET limit exceeded");
    });
    await get(API_PATH);

    expect(JSON.parse(env.HEALTH_STATE.store.get(BREAKER_KEY))).toMatchObject({
      state: "open",
      failures: 3,
    });
  });

  it("does not cache a failed read", async () => {
    env.HEALTH_STATE.store.set(BREAKER_KEY, openState());
    env.HEALTH_STATE.get.mockImplementation(async (key) => {
      if (key === BREAKER_KEY) throw new Error("KV GET limit exceeded");
      return null;
    });
    expect((await get(API_PATH)).status).toBe(200);

    env.HEALTH_STATE.get.mockImplementation(async (key) =>
      key === BREAKER_KEY ? JSON.parse(env.HEALTH_STATE.store.get(key)) : null
    );
    expect((await get(API_PATH)).status).toBe(503);
  });
});
