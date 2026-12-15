import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Reservation } from "@mbe/types";
import type { ReservationEvent } from "../services/events.js";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";

/**
 * Integration tests for the SSE event stream endpoint.
 *
 * These tests verify the actual wire format of SSE responses —
 * event types, data lines, JSON structure, and connection lifecycle.
 * No mocking of the stream producer.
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

// Dynamic import after mocks
const { buildApp } = await import("../app.js");
const { jwtVerify } = await import("jose");

describe("SSE Event Stream Integration", () => {
  let app: FastifyInstance;

  // Keeps buildApp() per test — do not hoist to beforeAll (#10190's
  // one-app-per-file direction). Several tests below assert an exact
  // app.reservationEvents.getConnectionCount(), and the route's cleanup
  // (events.ts's request.raw.on("close", ...)) never fires under
  // app.inject(): light-my-request's mocked request never emits "close",
  // so nothing ever decrements that counter. Sharing one app leaks every
  // test's connection into the next one's count, and its
  // vi.waitFor(() => ...toBe(1)) then hangs — confirmed locally: 5 of 9
  // tests here fail deterministically (not flakily) on a beforeAll
  // conversion, with or without an afterEach drain, because the
  // decrement this needs structurally cannot run.
  beforeEach(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns correct SSE headers", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/events/stream?testClose=100",
      headers: { "x-auth-bypass": "true" },
    });

    expect(response.headers["content-type"]).toBe("text/event-stream");
    expect(response.headers["cache-control"]).toBe("no-cache");
  });

  it("sends connected event on initial connection", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/events/stream?testClose=100",
      headers: { "x-auth-bypass": "true" },
    });

    const body = response.body;
    // Verify SSE wire format: "event: <type>\ndata: <json>\n\n"
    expect(body).toContain("event: connected");
    expect(body).toContain("data: ");

    // Extract and parse the data line
    const dataMatch = body.match(/event: connected\ndata: (.+)\n/);
    const dataLine = dataMatch?.[1];
    if (!dataLine) throw new Error("expected a matched data line");
    const parsed = JSON.parse(dataLine);
    expect(parsed.message).toBe("Connected to event stream");
  });

  it("broadcasts reservation events in SSE format", async () => {
    // Start the stream connection (inject returns when handler yields)
    const responsePromise = app.inject({
      method: "GET",
      url: "/api/v1/events/stream?testClose=100",
      headers: { "x-auth-bypass": "true" },
    });

    // Wait for the actual subscription, not a guessed delay: the server's
    // test-only auto-close (events.ts) fires on a FIXED 50ms timer regardless
    // of testClose, so a blind sleep here ate into that same window and left
    // the emit below racing the close with no margin (#10188-class flake).
    await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(1));

    // Emit a reservation event
    app.reservationEvents.emitChange({
      type: "reservation:created",
      venueId: "venue-1",
      timestamp: new Date().toISOString(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      data: { id: "res-123", guestName: "Test Guest" } as any,
    });

    const response = await responsePromise;
    const body = response.body;

    // Should contain both the connected event and the reservation event
    expect(body).toContain("event: connected");
    expect(body).toContain("event: reservation:created");
    expect(body).toContain("res-123");
  });

  it("filters events by venueId query parameter", async () => {
    const responsePromise = app.inject({
      method: "GET",
      url: "/api/v1/events/stream?venueId=venue-1&testClose=200",
      headers: { "x-auth-bypass": "true" },
    });

    await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(1));

    // Emit event for different venue — should be filtered out
    app.reservationEvents.emitChange({
      type: "reservation:created",
      venueId: "venue-2",
      timestamp: new Date().toISOString(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      data: { id: "res-other" } as any,
    });

    const response = await responsePromise;
    // Only the connected event should be present, not the filtered event
    expect(response.body).toContain("event: connected");
    expect(response.body).not.toContain("res-other");
  });

  it("delivers reservation:guest-signal only to the owning venue's stream", async () => {
    const responsePromise = app.inject({
      method: "GET",
      url: "/api/v1/events/stream?venueId=venue-1&testClose=200",
      headers: { "x-auth-bypass": "true" },
    });

    await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(1));

    app.reservationEvents.emitGuestSignal("venue-2", {
      reservationId: "res-other-venue",
      kind: "arrived",
    });
    app.reservationEvents.emitGuestSignal("venue-1", {
      reservationId: "res-own-venue",
      kind: "running-late",
      minutes: 15,
      eta: "2026-07-10T22:15:00.000Z",
    });

    const response = await responsePromise;
    expect(response.body).toContain("event: reservation:guest-signal");
    expect(response.body).toContain("res-own-venue");
    expect(response.body).not.toContain("res-other-venue");
  });

  it("testClose flag uses a fixed timeout — value is not user-controlled", async () => {
    // The testClose query param should be a boolean flag only.
    // Regardless of the numeric value passed, the connection must close within
    // a short fixed window (< 500ms). This guards against CodeQL js/resource-exhaustion:
    // user-controlled data must not flow into setTimeout().
    const start = Date.now();
    const response = await app.inject({
      method: "GET",
      // Pass a large numeric value — if user input controls the delay this would hang
      url: "/api/v1/events/stream?testClose=99999",
      headers: { "x-auth-bypass": "true" },
    });
    const elapsed = Date.now() - start;

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("event: connected");
    // Must complete well within 500ms regardless of the testClose value
    expect(elapsed).toBeLessThan(500);
  });

  it("rejects unauthenticated GET /api/v1/events/stream with 401", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/events/stream?testClose=100",
    });

    expect(response.statusCode).toBe(401);
  });

  describe("table-status:changed derived event", () => {
    // The test-only auto-close (see events.ts) closes the connection on a
    // FIXED 50ms timer regardless of the `testClose` query value, so the
    // triggering event must be emitted before that fires. Wait for the
    // actual subscription via getConnectionCount(), not a guessed delay —
    // same fix as the sibling tests above (#10188-class flake): a blind
    // setTimeout races the preHandler chain's completion on wall-clock time
    // and can drop the event under CI load.
    const STREAM_URL = "/api/v1/events/stream?venueId=venue-1&testClose=1";

    it("fires a table-status:changed delta when a reservation transitions to CANCELLED", async () => {
      const responsePromise = app.inject({
        method: "GET",
        url: STREAM_URL,
        headers: { "x-auth-bypass": "true" },
      });

      await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(1));

      app.reservationEvents.emitChange({
        type: "reservation:cancelled",
        venueId: "venue-1",
        timestamp: new Date().toISOString(),
        data: {
          id: "res-1",
          tableId: "table-9",
          status: "CANCELLED",
          startTime: "2026-06-01T18:00:00.000Z",
          endTime: "2026-06-01T20:00:00.000Z",
        } as unknown as Reservation,
      });

      const response = await responsePromise;
      const body = response.body;

      expect(body).toContain("event: reservation:cancelled");
      expect(body).toContain("event: table-status:changed");

      const dataMatch = body.match(/event: table-status:changed\ndata: (.+)\n/);
      const dataLine = dataMatch?.[1];
      if (!dataLine) throw new Error("expected a matched table-status:changed data line");
      const parsed = JSON.parse(dataLine);

      // Only the changed table, not a full floor-plan resync.
      expect(parsed.data).toEqual([{ tableId: "table-9", status: "available" }]);
      // Server sends the status primitive only — never a color token.
      expect(dataLine).not.toContain("colorToken");
      expect(dataLine).not.toContain("var(--rialto");
    });

    it("does not fire for events unrelated to a reservation/hold transition", async () => {
      const responsePromise = app.inject({
        method: "GET",
        url: STREAM_URL,
        headers: { "x-auth-bypass": "true" },
      });

      await vi.waitFor(() => expect(app.reservationEvents.getConnectionCount()).toBe(1));

      app.reservationEvents.emitChange({
        type: "guest:lapsing",
        venueId: "venue-1",
        timestamp: new Date().toISOString(),
        data: [],
      });

      const response = await responsePromise;
      expect(response.body).toContain("event: guest:lapsing");
      expect(response.body).not.toContain("event: table-status:changed");
    });
  });
});

describe("SSE stream venue authorization (issue #4016)", () => {
  let app: FastifyInstance;

  const SCOPED_STREAM_URL = "/api/v1/events/stream?venueId=venue-1&testClose=100";
  const UNSCOPED_STREAM_URL = "/api/v1/events/stream?testClose=100";

  const nonAdminPayload = (sub: string) => ({
    sub,
    email: "operator@example.com",
    permissions: ["staff"],
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
  });

  beforeEach(() => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    // The file-level jose mock above defaults jwtVerify to an admin payload —
    // reset so each test here controls the caller's identity/role explicitly.
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(async () => {
    await app?.close();
  });

  it("returns 403 when a non-admin caller is not a member of the requested venue", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: nonAdminPayload("auth0|non-member"),
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    app = await buildApp({ logger: false, venueMembershipLookup: lookup });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: SCOPED_STREAM_URL,
      headers: { authorization: "Bearer non-member-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(lookup).toHaveBeenCalledWith("auth0|non-member", "venue-1");
  });

  it("allows a non-admin caller who is a member of the requested venue (positive control)", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: nonAdminPayload("auth0|member-1"),
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-1");
    app = await buildApp({ logger: false, venueMembershipLookup: lookup });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: SCOPED_STREAM_URL,
      headers: { authorization: "Bearer member-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("event: connected");
    expect(lookup).toHaveBeenCalledWith("auth0|member-1", "venue-1");
  });

  it("returns 403 for a non-admin caller who omits venueId — unscoped subscriptions are no longer allowed", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: nonAdminPayload("auth0|no-venue"),
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    app = await buildApp({ logger: false, venueMembershipLookup: lookup });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: UNSCOPED_STREAM_URL,
      headers: { authorization: "Bearer no-venue-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("still allows an admin caller who omits venueId (unfiltered admin visibility unchanged)", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: {
        sub: "auth0|platform-admin",
        email: "admin@example.com",
        permissions: ["admin"],
        exp: Math.floor(Date.now() / 1000) + 3600,
        iat: Math.floor(Date.now() / 1000),
      },
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    app = await buildApp({ logger: false, venueMembershipLookup: lookup });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: UNSCOPED_STREAM_URL,
      headers: { authorization: "Bearer admin-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("Staff presence over SSE (Host Stand)", () => {
  let app: FastifyInstance;
  const PRESENCE_URL = "/api/v1/events/presence";

  const staffPayload = (sub: string, extra: Record<string, unknown> = {}) => ({
    sub,
    email: `${sub}@example.com`,
    permissions: ["staff"],
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    ...extra,
  });

  const payloads: Record<string, ReturnType<typeof staffPayload>> = {
    "token-alice": staffPayload("auth0|alice", { name: "Alice" }),
    "token-bob": staffPayload("auth0|bob"),
    "token-outsider": staffPayload("auth0|outsider"),
  };

  const post = (token: string | null, body: Record<string, unknown>) =>
    app.inject({
      method: "POST",
      url: PRESENCE_URL,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: body,
    });

  beforeEach(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    vi.mocked(jwtVerify).mockReset();
    vi.mocked(jwtVerify).mockImplementation((async (token: string) => ({
      payload: payloads[token],
      protectedHeader: { alg: "RS256" },
    })) as never);
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(
        async (sub, venueId) => sub !== "auth0|outsider" && venueId === "venue-1"
      );
    app = await buildApp({ logger: false, venueMembershipLookup: lookup });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("replies 204 and emits one snapshot listing both users, with names and no email", async () => {
    const seen: ReservationEvent[] = [];
    app.reservationEvents.onChange((event) => seen.push(event));

    const first = await post("token-alice", {
      venueId: "venue-1",
      focus: { kind: "table", id: "t-1" },
    });
    const second = await post("token-bob", { venueId: "venue-1", action: "seating" });

    expect(first.statusCode).toBe(204);
    expect(second.statusCode).toBe(204);
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    const [event] = seen;
    expect(event?.type).toBe("presence:changed");
    expect(event?.venueId).toBe("venue-1");
    expect(event?.data).toEqual({
      users: [
        {
          userId: "auth0|alice",
          name: "Alice",
          colorIndex: 0,
          focus: { kind: "table", id: "t-1" },
          action: "viewing",
        },
        { userId: "auth0|bob", name: null, colorIndex: 1, focus: null, action: "seating" },
      ],
    });
    expect(JSON.stringify(event)).not.toContain("@example.com");
  });

  it("returns 403 and leaves the store untouched for a user who is not a member of the venue", async () => {
    const seen: ReservationEvent[] = [];
    app.reservationEvents.onChange((event) => seen.push(event));

    const denied = await post("token-outsider", { venueId: "venue-1" });
    // A member's heartbeat flushes the next snapshot: it must not list the outsider.
    await post("token-alice", { venueId: "venue-1" });
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    expect(denied.statusCode).toBe(403);
    expect(JSON.stringify(seen[0]?.data)).not.toContain("auth0|outsider");
  });

  it("returns 401 when unauthenticated", async () => {
    const response = await post(null, { venueId: "venue-1" });

    expect(response.statusCode).toBe(401);
  });

  it("returns 400 for an unknown focus kind and for an id over 64 characters", async () => {
    const badKind = await post("token-alice", {
      venueId: "venue-1",
      focus: { kind: "booth", id: "x" },
    });
    const longId = await post("token-alice", {
      venueId: "venue-1",
      focus: { kind: "table", id: "x".repeat(65) },
    });

    expect(badKind.statusCode).toBe(400);
    expect(longId.statusCode).toBe(400);
  });

  it("returns 429 with Retry-After on the 31st request in a minute, leaving other users unaffected", async () => {
    for (let i = 0; i < 30; i += 1) {
      const ok = await post("token-alice", { venueId: "venue-1" });
      expect(ok.statusCode).toBe(204);
    }
    const limited = await post("token-alice", { venueId: "venue-1" });
    const other = await post("token-bob", { venueId: "venue-1" });

    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect(other.statusCode).toBe(204);
  });
});
