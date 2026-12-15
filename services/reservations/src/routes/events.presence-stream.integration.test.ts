import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";

/**
 * Wire-level venue boundary for `presence:changed`: two open streams, one
 * snapshot. Its own file because the SSE per-IP connection cap is module-level
 * and events.integration.test.ts has already used it up (inject never closes).
 */

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn().mockResolvedValue({
    payload: {
      sub: "auth0|ana",
      permissions: ["staff"],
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

describe("presence:changed over SSE", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    app = await buildApp({ logger: false, venueMembershipLookup: lookup });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("reaches the same venue's stream only", async () => {
    const stream = (venueId: string) =>
      app.inject({
        method: "GET",
        url: `/api/v1/events/stream?venueId=${venueId}&testClose=1`,
        headers: { authorization: "Bearer tok" },
      });
    const streamA = stream("venue-1");
    const streamB = stream("venue-2");
    await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(2));

    app.reservationEvents.emitChange({
      type: "presence:changed",
      venueId: "venue-1",
      timestamp: "2026-12-15T18:00:00.000Z",
      data: { users: [] },
    });

    expect((await streamA).body).toContain("event: presence:changed");
    expect((await streamB).body).not.toContain("presence:changed");
  });
});
