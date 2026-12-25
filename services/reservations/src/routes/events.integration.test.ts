import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Reservation } from "@mbe/types";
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

  // One app for the block: events.ts's idempotent disconnect cleanup fires on
  // testClose as well as request close, so every stream releases its listener
  // and decrements getConnectionCount() back to 0 before inject() resolves.
  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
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
  let activeLookup: VenueMembershipLookup = async () => false;

  const SCOPED_STREAM_URL = "/api/v1/events/stream?venueId=venue-1&testClose=100";
  const UNSCOPED_STREAM_URL = "/api/v1/events/stream?testClose=100";

  const nonAdminPayload = (sub: string) => ({
    sub,
    email: "operator@example.com",
    permissions: ["staff"],
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
  });

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    activeLookup = async () => false;
    // The file-level jose mock above defaults jwtVerify to an admin payload —
    // reset so each test here controls the caller's identity/role explicitly.
    vi.mocked(jwtVerify).mockReset();
  });

  it("returns 403 when a non-admin caller is not a member of the requested venue", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: nonAdminPayload("auth0|non-member"),
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    activeLookup = lookup;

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
    activeLookup = lookup;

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
    activeLookup = lookup;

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
    activeLookup = lookup;

    const response = await app.inject({
      method: "GET",
      url: UNSCOPED_STREAM_URL,
      headers: { authorization: "Bearer admin-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/events/presence (Host Stand presence)", () => {
  let app: FastifyInstance;
  let activeLookup: VenueMembershipLookup = async () => false;
  const activeListeners: Array<(event: { type: string; venueId: string; data: never }) => void> =
    [];

  const staffPayload = (sub: string, extra: Record<string, unknown> = {}) => ({
    sub,
    email: `${sub}@secret.example.com`,
    permissions: ["staff"],
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    ...extra,
  });

  const asUser = (sub: string, extra: Record<string, unknown> = {}) => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: staffPayload(sub, extra),
      protectedHeader: { alg: "RS256" },
    } as never);
  };

  const post = (body: unknown, token = "tok") =>
    app.inject({
      method: "POST",
      url: "/api/v1/events/presence",
      headers: { authorization: `Bearer ${token}` },
      payload: body as object,
    });

  /** Collects every presence:changed event the emitter fires for `venueId` (cleaned up in afterEach). */
  const collectPresence = (venueId?: string) => {
    const seen: Array<{ venueId: string; data: { users: Array<Record<string, unknown>> } }> = [];
    const listener = (event: { type: string; venueId: string; data: never }) => {
      if (event.type === "presence:changed" && (!venueId || event.venueId === venueId)) {
        seen.push({ venueId: event.venueId, data: event.data });
      }
    };
    app.reservationEvents.on("change", listener);
    activeListeners.push(listener);
    return seen;
  };

  const memberOf = (...venues: string[]) =>
    vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venues.includes(venueId));

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    activeLookup = async () => false;
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(() => {
    for (const listener of activeListeners.splice(0)) {
      app.reservationEvents.off("change", listener);
    }
  });

  it("replies 204 and emits one snapshot listing both users, never an email", async () => {
    activeLookup = memberOf("venue-p1");
    const seen = collectPresence("venue-p1");

    asUser("auth0|ana", { name: "Ana" });
    expect(
      (await post({ venueId: "venue-p1", focus: { kind: "table", id: "t1" } })).statusCode
    ).toBe(204);
    asUser("auth0|bo");
    expect((await post({ venueId: "venue-p1" })).statusCode).toBe(204);

    await vi.waitFor(() => expect(seen).toHaveLength(1));
    const users = seen[0]?.data.users ?? [];
    expect(users).toEqual([
      {
        userId: "auth0|ana",
        name: "Ana",
        colorIndex: 0,
        focus: { kind: "table", id: "t1" },
        action: "viewing",
      },
      { userId: "auth0|bo", name: null, colorIndex: 1, focus: null, action: "viewing" },
    ]);
    expect(JSON.stringify(seen)).not.toContain("secret.example.com");
  });

  it.each([
    ["ana@secret.example.com", "venue-p2a"],
    ["Ana at ana@home", "venue-p2b"],
  ])("reports name null when the name claim contains an @ (%s)", async (claim, venueId) => {
    activeLookup = memberOf(venueId);
    const seen = collectPresence(venueId);
    asUser("auth0|ana", { name: claim });
    await post({ venueId });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.data.users[0]?.name).toBeNull();
    expect(JSON.stringify(seen)).not.toContain("@");
  });

  it("emits one snapshot for the same heartbeat delivered twice", async () => {
    activeLookup = memberOf("venue-p3");
    const seen = collectPresence("venue-p3");
    asUser("auth0|ana");
    await post({ venueId: "venue-p3" });
    await post({ venueId: "venue-p3" });
    // The debounce timer is removed from `pending` before it fires (presence-store.ts), so
    // once `seen` reaches length 1 there is no outstanding timer left that could add a second
    // entry later — asserting here needs no further wait (mbe-hourly-fix, was a real 400ms sleep).
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen).toHaveLength(1);
  });

  it("returns 403 for a non-member, touching nothing and emitting nothing", async () => {
    activeLookup = memberOf("venue-p4");
    const seen = collectPresence("venue-B");
    asUser("auth0|outsider");
    const response = await post({ venueId: "venue-B" });
    expect(response.statusCode).toBe(403);
    // requireVenueAccess runs as a preHandler before the route body, so a 403 here means
    // presence.heartbeat (and its schedule()) never ran — nothing is pending to wait out
    // (mbe-hourly-fix, was a real 400ms sleep that could never catch a regression here).
    expect(seen).toEqual([]);
  });

  it("returns 401 when unauthenticated", async () => {
    activeLookup = memberOf("venue-p5");
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/events/presence",
      payload: { venueId: "venue-p5" },
    });
    expect(response.statusCode).toBe(401);
  });

  it("returns 400 for an unknown focus kind or an id over 64 characters", async () => {
    activeLookup = memberOf("venue-p6");
    asUser("auth0|ana");
    const badKind = await post({ venueId: "venue-p6", focus: { kind: "chair", id: "x" } });
    const longId = await post({
      venueId: "venue-p6",
      focus: { kind: "table", id: "x".repeat(65) },
    });
    expect(badKind.statusCode).toBe(400);
    expect(longId.statusCode).toBe(400);
  });

  // The two-stream venue-boundary test lives in events.presence-stream.integration.test.ts:
  // the module-level SSE per-IP cap (10) is already used up by this file's streams.
  it("returns 429 with Retry-After on the 31st request in a minute, other users unaffected", async () => {
    activeLookup = memberOf("venue-p7");
    asUser("auth0|ana-rl");
    const codes: number[] = [];
    let last: Awaited<ReturnType<typeof post>> | undefined;
    for (let i = 0; i < 31; i += 1) {
      last = await post({ venueId: "venue-p7" });
      codes.push(last.statusCode);
    }
    expect(codes.slice(0, 30).every((code) => code === 204)).toBe(true);
    expect(codes[30]).toBe(429);
    expect(last?.headers["retry-after"]).toBeDefined();

    asUser("auth0|bo-rl");
    expect((await post({ venueId: "venue-p7" })).statusCode).toBe(204);
  });
});
