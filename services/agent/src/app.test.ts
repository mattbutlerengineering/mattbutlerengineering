import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// The MCP route's own 503 check (below) only needs `venues.list` to reject; a
// real unreachable-host call rejects just as fast, but api-client's default
// retry (3 attempts, exponential backoff) adds ~7s of real sleeps between
// attempts first.
vi.mock("@mbe/api-client", () => ({
  createApiClient: () => ({
    venues: { list: vi.fn().mockRejectedValue(new TypeError("fetch failed")) },
  }),
}));

import { buildApp } from "./app.js";
import { db } from "./services/database.js";

describe("App factory", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("builds and starts the app", async () => {
    const app = await buildApp({ logger: false });
    expect(app).toBeDefined();
    await app.close();
  });

  it("shuts the database down when the app closes (#6373)", async () => {
    vi.mocked(db.shutdown).mockClear();
    const app = await buildApp({ logger: false });
    await app.ready();
    expect(db.shutdown).not.toHaveBeenCalled();

    await app.close();

    expect(db.shutdown).toHaveBeenCalledTimes(1);
  });

  it("lets a personal access token reach /api/gen/mcp past the global JWT hook", async () => {
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.API_BASE_URL = "http://127.0.0.1:1";
    const app = await buildApp({ logger: false });
    const headers = { authorization: `Bearer mbe_pat_${"x".repeat(43)}` };
    // A non-excluded route: the global hook rejects a non-JWT bearer.
    const hook = await app.inject({ method: "POST", url: "/api/gen/agent", headers, payload: {} });
    expect(hook.statusCode).toBe(401);
    // /api/gen/mcp: the route's own check answers (the API is unreachable, so 503, not the hook's 401).
    const mcp = await app.inject({ method: "POST", url: "/api/gen/mcp", headers, payload: {} });
    expect(mcp.statusCode).not.toBe(401);
    await app.close();
  });

  it("isolates guest mbe_gat_ tokens from Auth0 routes and staff /api/gen/mcp (#13691)", async () => {
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.API_BASE_URL = "http://127.0.0.1:1";
    delete process.env.INTERNAL_SERVICE_TOKEN;
    const app = await buildApp({ logger: false });
    const guestHeaders = { authorization: `Bearer mbe_gat_${"x".repeat(43)}` };
    const staffHeaders = { authorization: `Bearer mbe_pat_${"x".repeat(43)}` };

    // Auth0 route: global JWT hook rejects guest token with 401.
    const auth0 = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      headers: guestHeaders,
      payload: {},
    });
    expect(auth0.statusCode).toBe(401);

    // Staff MCP route: rejects guest token with 401 and staff realm.
    const staffMcp = await app.inject({
      method: "POST",
      url: "/api/gen/mcp",
      headers: guestHeaders,
      payload: {},
    });
    expect(staffMcp.statusCode).toBe(401);
    expect(staffMcp.headers["www-authenticate"]).toBe('Bearer realm="mbe-mcp"');

    // Guest MCP route: rejects staff PAT with 401 and guest realm.
    const patOnGuest = await app.inject({
      method: "POST",
      url: "/api/gen/guest-mcp",
      headers: staffHeaders,
      payload: {},
    });
    expect(patOnGuest.statusCode).toBe(401);
    expect(patOnGuest.headers["www-authenticate"]).toBe('Bearer realm="mbe-guest-mcp"');

    // Guest MCP route: passes the global JWT hook and fails closed with 503 when unconfigured.
    const guestMcp = await app.inject({
      method: "POST",
      url: "/api/gen/guest-mcp",
      headers: guestHeaders,
      payload: {},
    });
    expect(guestMcp.statusCode).toBe(503);
    await app.close();
  });

  it("lets /api/gen/public/venues/:slug/bot bypass the global JWT hook (#12949)", async () => {
    process.env.AUTH_AUTHORITY = "https://auth.example.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.API_BASE_URL = "http://127.0.0.1:1";
    const app = await buildApp({ logger: false });
    // Invalid slug reaches the route handler (400), never the JWT hook (401).
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/public/venues/bad_slug!/bot",
      payload: { messages: [{ role: "user", content: "Hi" }] },
    });
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
