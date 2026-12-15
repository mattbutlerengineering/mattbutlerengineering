import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Wire-format test for `presence:changed`. Lives apart from
 * events.integration.test.ts because the SSE connection manager's per-IP cap
 * (10) is module-level and that file already uses it up: the close handler
 * never fires under app.inject().
 */

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn().mockResolvedValue({
    payload: {
      sub: "test-user",
      email: "test@example.com",
      permissions: ["admin"],
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
    },
    protectedHeader: { alg: "RS256" },
  }),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

const { buildApp } = await import("../app.js");

const marker = (userId: string) => ({
  userId,
  name: null,
  colorIndex: 0,
  focus: null,
  action: "viewing" as const,
});

describe("presence:changed on the SSE wire", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("reaches the owning venue's stream and never another venue's", async () => {
    const streamFor = (venueId: string) =>
      app.inject({
        method: "GET",
        url: `/api/v1/events/stream?venueId=${venueId}&testClose=200`,
        headers: { "x-auth-bypass": "true" },
      });
    const venueOne = streamFor("venue-1");
    const venueTwo = streamFor("venue-2");
    await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(2));

    app.reservationEvents.emitChange({
      type: "presence:changed",
      venueId: "venue-1",
      timestamp: new Date().toISOString(),
      data: { users: [marker("user-in-venue-1")] },
    });

    const [one, two] = await Promise.all([venueOne, venueTwo]);
    expect(one.body).toContain("event: presence:changed");
    expect(one.body).toContain("user-in-venue-1");
    expect(two.body).not.toContain("presence:changed");
    expect(two.body).not.toContain("user-in-venue-1");
  });
});
