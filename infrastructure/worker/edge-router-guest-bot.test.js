import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import edgeRouter from "./edge-router.js";
import { CIRCUIT_BREAKER_KEY_PREFIX } from "./circuit-breaker.js";

function createEnv() {
  const store = new Map();
  return {
    API_ORIGIN: "https://api.mattbutlerengineering.com",
    HEALTH_STATE: {
      get: vi.fn(async (key) => store.get(key) ?? null),
      put: vi.fn(async (key, val) => {
        store.set(key, val);
      }),
    },
    RATE_LIMIT_PUBLIC: {
      limit: vi.fn(async () => ({ success: true })),
    },
    RATE_LIMIT_API: {
      limit: vi.fn(async () => ({ success: true })),
    },
    ANALYTICS: { writeDataPoint: vi.fn() },
    _store: store,
  };
}

describe("public guest bot edge routing (#12949)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ reply: "hi" }), { status: 200 }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rate-limits POST /public/venues/:slug/bot via RATE_LIMIT_PUBLIC and uses the agent circuit breaker", async () => {
    const env = createEnv();
    const res = await edgeRouter.fetch(
      new Request("https://mattbutlerengineering.com/public/venues/the-oak/bot", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.10",
        },
        body: JSON.stringify({ messages: [{ role: "user", content: "Open at 7?" }] }),
      }),
      env
    );

    expect(res.status).toBe(200);
    expect(env.RATE_LIMIT_PUBLIC.limit).toHaveBeenCalledWith({
      key: "_public_:203.0.113.10",
    });
    expect(env.RATE_LIMIT_API.limit).not.toHaveBeenCalled();

    // Verify circuit-breaker key is scoped to `agent`, not `reservations`.
    const cbGetCalls = env.HEALTH_STATE.get.mock.calls.map((c) => c[0]);
    expect(cbGetCalls).toContain(`${CIRCUIT_BREAKER_KEY_PREFIX}agent`);
    expect(cbGetCalls).not.toContain(`${CIRCUIT_BREAKER_KEY_PREFIX}reservations`);

    const forwarded = globalThis.fetch.mock.calls[0][0];
    expect(new URL(forwarded.url).pathname).toBe("/api/gen/public/venues/the-oak/bot");
  });

  it("keeps /public/v1/venues/:slug/* on the reservations circuit breaker", async () => {
    const env = createEnv();
    await edgeRouter.fetch(
      new Request("https://mattbutlerengineering.com/public/v1/venues/the-oak", {
        method: "GET",
        headers: { "CF-Connecting-IP": "203.0.113.10" },
      }),
      env
    );

    const cbGetCalls = env.HEALTH_STATE.get.mock.calls.map((c) => c[0]);
    expect(cbGetCalls).toContain(`${CIRCUIT_BREAKER_KEY_PREFIX}reservations`);
    expect(cbGetCalls).not.toContain(`${CIRCUIT_BREAKER_KEY_PREFIX}agent`);
  });

  it("returns 429 when RATE_LIMIT_PUBLIC rejects a guest bot request", async () => {
    const env = createEnv();
    env.RATE_LIMIT_PUBLIC.limit.mockResolvedValueOnce({ success: false });

    const res = await edgeRouter.fetch(
      new Request("https://mattbutlerengineering.com/public/venues/the-oak/bot", {
        method: "POST",
        headers: { "CF-Connecting-IP": "203.0.113.10" },
      }),
      env
    );

    expect(res.status).toBe(429);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
