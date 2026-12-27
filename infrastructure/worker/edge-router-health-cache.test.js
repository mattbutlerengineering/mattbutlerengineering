/**
 * The health history endpoints read one KV key per day or hour, so their
 * responses are kept in the edge cache instead of being rebuilt per request.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import router from "./edge-router.js";

function makeCache() {
  const stored = new Map();
  return {
    match: async (request) => stored.get(request.url)?.clone(),
    put: async (request, response) => {
      stored.set(request.url, response);
    },
  };
}

function makeEnv() {
  return { HEALTH_STATE: { get: vi.fn(async () => null) } };
}

const get = (env, path) =>
  router.fetch(new Request(`https://mattbutlerengineering.com${path}`), env);

const historyReads = (env) =>
  env.HEALTH_STATE.get.mock.calls.filter(([key]) => /^(uptime|latency)\//.test(key)).length;

afterEach(() => vi.unstubAllGlobals());

describe.each(["/health/uptime", "/health/performance"])("%s caching", (path) => {
  it("reads the history once across repeated requests, whatever the query string", async () => {
    vi.stubGlobal("caches", { default: makeCache() });
    const env = makeEnv();

    const first = await get(env, path);
    const reads = historyReads(env);
    const second = await get(env, `${path}?t=1`);

    expect(reads).toBeGreaterThan(0);
    expect(historyReads(env)).toBe(reads);
    expect(first.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(await second.json()).toEqual(await first.json());
  });

  it("does not cache a response built from a failed read", async () => {
    vi.stubGlobal("caches", { default: makeCache() });
    const env = makeEnv();
    env.HEALTH_STATE.get.mockImplementation(async () => {
      throw new Error("429");
    });

    const failed = await get(env, path);
    const reads = historyReads(env);
    env.HEALTH_STATE.get.mockImplementation(async () => null);
    await get(env, path);

    expect(failed.headers.get("Cache-Control")).toBeNull();
    expect(historyReads(env)).toBe(reads * 2);
  });

  it("still answers when the cache throws", async () => {
    vi.stubGlobal("caches", {
      default: {
        match: async () => {
          throw new Error("cache down");
        },
        put: async () => {
          throw new Error("cache down");
        },
      },
    });

    const response = await get(makeEnv(), path);

    expect(response.status).toBe(200);
  });
});
