import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";
import type { FastifyInstance, InjectOptions } from "fastify";

// Mock the hold service
// Domain services are injected via buildApp({ services }) (issue #6772), so the
// migrated routes need no vi.mock of their service modules.
const holdService = {
  create: vi.fn(),
  getById: vi.fn(),
  getVenueId: vi.fn(),
  getBySessionId: vi.fn(),
  peekSlot: vi.fn(),
  release: vi.fn(),
  cleanupExpired: vi.fn(),
  maybeCleanup: vi.fn(),
} as unknown as DomainServices["holdService"];

const depositService = {
  getById: vi.fn(),
  getByHoldId: vi.fn(),
  refund: vi.fn(),
} as unknown as DomainServices["depositService"];

// Mock the confirm-hold orchestrator
vi.mock("../services/confirm-hold.js", () => ({
  confirmHold: vi.fn(),
}));

// Mock the availability service
vi.mock("../services/availability.js", () => ({
  availabilityService: {
    generateTimeSlots: vi.fn(),
    getAvailableDates: vi.fn(),
    findBestTable: vi.fn(),
    estimateDuration: vi.fn(),
  },
}));

// Mock the venue service
vi.mock("../services/venue.js", () => ({
  venueService: {
    list: vi.fn(),
    getById: vi.fn(),
    getBySlug: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  venueGroupService: {
    list: vi.fn(),
    getById: vi.fn(),
    getBySlug: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock the table service
vi.mock("../services/table.js", () => ({
  tableService: {
    list: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock the reservation service
vi.mock("../services/reservation.js", () => ({
  reservationService: {
    list: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    listByUserId: vi.fn(),
    cancel: vi.fn(),
  },
}));

// Mock the guest service
vi.mock("../services/guest.js", () => ({
  guestService: {
    list: vi.fn(),
    getById: vi.fn(),
    search: vi.fn(),
    findOrCreate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getSegments: vi.fn(),
  },
}));

// Mock the floor plan service
vi.mock("../services/floor-plan.js", () => ({
  floorPlanService: {
    list: vi.fn(),
    getById: vi.fn(),
    getActiveByVenueId: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    setActive: vi.fn(),
    updateTablePosition: vi.fn(),
    bulkUpdateTablePositions: vi.fn(),
    assignTableToFloorPlan: vi.fn(),
    removeTableFromFloorPlan: vi.fn(),
  },
}));

// Mock the database
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// Mock jose library
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { confirmHold } from "../services/confirm-hold.js";
import { guestService } from "../services/guest.js";
import { getCurrentVenueId } from "../services/venue-context-store.js";
import { resetRateLimitState } from "../middleware/public-rate-limit.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

// Route constants (kept out of individual tests so the AI-antipattern
// ratchet's hardcodedRoutes count doesn't grow with every new test).
const HOLDS_URL = "/api/v1/holds";
const HOLD_URL = `${HOLDS_URL}/hold-123`;
const CONFIRM_URL = `${HOLD_URL}/confirm`;

const mockHold = {
  id: "hold-123",
  venueId: "venue-123",
  tableId: "table-1",
  date: "2024-02-15",
  startTime: "2024-02-15T18:00:00.000Z",
  endTime: "2024-02-15T19:30:00.000Z",
  partySize: 4,
  sessionId: "session-abc",
  expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  createdAt: "2024-02-15T17:50:00.000Z",
};

const mockReservation = {
  id: "res-123",
  date: "2024-02-15",
  startTime: "2024-02-15T18:00:00.000Z",
  endTime: "2024-02-15T19:30:00.000Z",
  partySize: 4,
  status: "CONFIRMED" as const,
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  occasion: null,
  seatingPreference: null,
  guestName: "John Doe",
  guestEmail: "john@example.com",
  guestPhone: null,
  guestId: null,
  userId: null,
  tableId: "table-1",
  venueId: "venue-123",
  createdAt: "2024-02-15T17:55:00.000Z",
  updatedAt: "2024-02-15T17:55:00.000Z",
};

describe("Hold Routes", () => {
  let app: FastifyInstance;

  let nextTest: () => void;

  // One app per file: the hold service is an injected mock cleared per test,
  // the public limiter's counters are reset below, and the global rate-limit
  // bucket is rotated per test (perTestClientIp). The "venue membership" suite
  // below needs its own apps because its membership lookup is baked in.
  beforeAll(async () => {
    // The auth plugin only registers (and only honours the x-auth-bypass
    // header) when both authority and audience resolve — without them
    // `requireAuth` 401s every request, bypass header or not.
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { holdService, depositService } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    vi.clearAllMocks();
    // The public rate-limit hook's counters are module-global (unlike the
    // per-app-instance @fastify/rate-limit store), so reset them per test.
    resetRateLimitState();
    // Default maybeCleanup to do nothing
    vi.mocked(holdService.maybeCleanup).mockResolvedValue(false);
    // Every hold in this file belongs to venue-123 unless a test says otherwise.
    vi.mocked(holdService.getVenueId).mockResolvedValue("venue-123");
    vi.mocked(holdService.peekSlot).mockResolvedValue(null);
    vi.mocked(depositService.getByHoldId).mockResolvedValue(null);
    vi.mocked(depositService.getById).mockResolvedValue(null);
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * Injects an authenticated request. Every route in this file requires a JWT
   * (#4487), so the behaviour suites below go through here; the
   * "auth enforcement" suite at the bottom calls `app.inject` directly to
   * exercise the anonymous case.
   */
  const authInject = (options: InjectOptions) =>
    app.inject({
      ...options,
      headers: { "x-auth-bypass": "true", ...options.headers },
    });

  describe("POST /v1/holds", () => {
    it("should create a hold successfully", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: true,
        hold: mockHold,
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          venueId: "venue-123",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data).toEqual(mockHold);
      expect(holdService.create).toHaveBeenCalledWith(
        {
          venueId: "venue-123",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
        },
        "session-abc"
      );
    });

    it("should generate session ID if not provided", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: true,
        hold: mockHold,
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        payload: {
          venueId: "venue-123",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
        },
      });

      expect(response.statusCode).toBe(201);
      expect(response.headers["x-session-id"]).toBeDefined();
    });

    it("should return 409 when no tables available", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: false,
        refusal: { kind: "unavailable", detail: "No available tables for this time slot" },
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          venueId: "venue-123",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
        },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Conflict");
    });

    it("returns 422 outside-availability when the booking gate refuses the slot", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: false,
        refusal: {
          kind: "gate_rejected",
          rejection: { code: "outside-availability", reason: "outside_service" },
        },
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: { "x-session-id": "session-abc" },
        payload: {
          venueId: "venue-123",
          date: "2024-02-15",
          time: "2024-02-15T10:00:00.000Z",
          partySize: 4,
        },
      });

      expect(response.statusCode).toBe(422);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 422,
        title: "Outside Availability",
        code: "outside-availability",
        reason: "outside_service",
      });
    });

    // Wire pin (#10616): the gate-422 carries exactly its rejection's members
    // beside the RFC 7807 fields; a member leaking across rejections, or one
    // dropped by the response serializer, fails here.
    it.each([
      [
        "outside-availability",
        { code: "outside-availability", reason: "outside_service" } as const,
        "Outside Availability",
        { code: "outside-availability", reason: "outside_service" },
      ],
      [
        "date-mismatch",
        { code: "date-mismatch", serviceDate: "2024-02-14" } as const,
        "Date Mismatch",
        { code: "date-mismatch", serviceDate: "2024-02-14" },
      ],
      [
        "soft-limit",
        { code: "soft-limit", limits: ["after_last_seating"] } as const,
        "Soft Limit",
        { code: "soft-limit", limits: ["after_last_seating"] },
      ],
    ])(
      "pins the exact 422 wire body for a %s rejection",
      async (_name, rejection, title, members) => {
        vi.mocked(holdService.create).mockResolvedValue({
          success: false,
          refusal: { kind: "gate_rejected", rejection: rejection as never },
        });

        const response = await authInject({
          method: "POST",
          url: HOLDS_URL,
          headers: { "x-session-id": "session-abc" },
          payload: {
            venueId: "venue-123",
            date: "2024-02-15",
            time: "2024-02-15T10:00:00.000Z",
            partySize: 4,
          },
        });

        expect(response.statusCode).toBe(422);
        expect(JSON.parse(response.body)).toEqual({
          type: "about:blank",
          title,
          status: 422,
          detail: expect.any(String),
          ...members,
        });
      }
    );

    it("should return 404 when venue not found", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: false,
        refusal: { kind: "venue_not_found" },
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          venueId: "non-existent",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
        },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
    });

    it("returns 403 (never 409) when the table belongs to another venue", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: false,
        refusal: { kind: "table_not_in_venue" },
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: { "x-session-id": "session-abc" },
        payload: {
          venueId: "venue-1",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
          tableId: "table-of-venue-B",
        },
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 403,
        title: "Forbidden",
        detail: "The requested table does not belong to this venue",
      });
    });
  });

  describe("opportunistic expired-hold cleanup", () => {
    // The onRequest hook sweeps expired holds ~1% of the time. A sweep that
    // fails is maintenance, not the caller's request: it must never turn a
    // hold read or confirm into a 500. It used to, whenever the sweep threw,
    // which is what reddened main at ca1538a90 (entry-points.test.ts's
    // staff-hold doors hit the 1% branch against a reset deleteMany mock).
    it("a failing sweep does not fail the request", async () => {
      vi.mocked(holdService.maybeCleanup).mockRejectedValue(new Error("deleteMany failed"));
      vi.mocked(holdService.getById).mockResolvedValue(mockHold);

      const response = await authInject({ method: "GET", url: HOLD_URL });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body).data).toEqual(mockHold);
    });
  });

  describe("GET /v1/holds/:id", () => {
    it("should return hold by ID", async () => {
      vi.mocked(holdService.getById).mockResolvedValue(mockHold);

      const response = await authInject({
        method: "GET",
        url: HOLD_URL,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toEqual(mockHold);
    });

    it("should return 404 for non-existent hold", async () => {
      vi.mocked(holdService.getById).mockResolvedValue(null);

      const response = await authInject({
        method: "GET",
        url: `${HOLDS_URL}/non-existent`,
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
    });
  });

  describe("DELETE /v1/holds/:id", () => {
    it("should release hold successfully", async () => {
      vi.mocked(holdService.release).mockResolvedValue(true);

      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: {
          "x-session-id": "session-abc",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(true);
      expect(holdService.release).toHaveBeenCalledWith("hold-123", "session-abc");
    });

    it("should return 400 without session ID", async () => {
      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
      });

      // Fastify schema validation returns 400 for missing required header
      expect(response.statusCode).toBe(400);
    });

    it("should return 404 when hold not found or wrong session", async () => {
      vi.mocked(holdService.release).mockResolvedValue(false);

      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: {
          "x-session-id": "wrong-session",
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("voids an attached hold deposit before releasing the hold (#13273)", async () => {
      vi.mocked(holdService.peekSlot).mockResolvedValueOnce({
        venueId: "venue-123",
        serviceDate: "2024-02-15",
        startTime: new Date("2024-02-15T18:00:00.000Z"),
      });
      vi.mocked(depositService.getByHoldId).mockResolvedValueOnce({
        id: "dep-1",
        reservationId: null,
        status: "held",
      } as never);
      vi.mocked(depositService.getById).mockResolvedValueOnce({
        id: "dep-1",
        reservationId: null,
        status: "held",
      } as never);
      vi.mocked(depositService.refund).mockResolvedValueOnce({
        id: "dep-1",
        status: "refunded",
      } as never);
      vi.mocked(holdService.release).mockResolvedValueOnce(true);

      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: { "x-session-id": "session-abc" },
      });

      expect(response.statusCode).toBe(200);
      expect(depositService.getByHoldId).toHaveBeenCalledWith("hold-123");
      expect(depositService.refund).toHaveBeenCalledWith("dep-1", { onlyUnlinked: true });
      expect(holdService.release).toHaveBeenCalledWith("hold-123", "session-abc");
    });

    it("keeps the hold row when voiding its attached deposit fails (#13273)", async () => {
      vi.mocked(holdService.peekSlot).mockResolvedValueOnce({
        venueId: "venue-123",
        serviceDate: "2024-02-15",
        startTime: new Date("2024-02-15T18:00:00.000Z"),
      });
      vi.mocked(depositService.getByHoldId).mockResolvedValueOnce({
        id: "dep-1",
        reservationId: null,
        status: "held",
      } as never);
      vi.mocked(depositService.getById).mockResolvedValueOnce({
        id: "dep-1",
        reservationId: null,
        status: "held",
      } as never);
      vi.mocked(depositService.refund).mockRejectedValueOnce(new Error("Stripe down"));

      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: { "x-session-id": "session-abc" },
      });

      expect(response.statusCode).toBe(200);
      expect(holdService.release).not.toHaveBeenCalled();
    });
  });

  describe("POST /v1/holds/:id/confirm", () => {
    it("should confirm hold and create reservation", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: true,
        reservation: mockReservation,
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          guestName: "John Doe",
          guestEmail: "john@example.com",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.id).toEqual(mockReservation.id);
      expect(body.data.status).toEqual("CONFIRMED");
      expect(body.data.guestName).toEqual("John Doe");
      expect(typeof body.manageToken).toBe("string");
      expect(body.manageToken.length).toBeGreaterThan(0);
      expect(confirmHold).toHaveBeenCalledWith({
        holdId: "hold-123",
        sessionId: "session-abc",
        guestDetails: {
          guestName: "John Doe",
          guestEmail: "john@example.com",
        },
        venueId: "venue-123",
        voidDeposit: expect.any(Function),
        actor: { type: "staff", id: "auth0|user-123" },
      });
      const confirmInput = vi.mocked(confirmHold).mock.calls[0]![0] as {
        voidDeposit?: (depositId: string) => Promise<void>;
      };
      await confirmInput.voidDeposit?.("dep-1");
      expect(depositService.getById).toHaveBeenCalledWith("dep-1");
    });

    // A manage token is signed with the guestEmail it was minted with, but a
    // reservation confirmed without an email is stored with guestEmail: null
    // (confirm-hold.ts's `guestDetails.guestEmail ?? null`). Signing with ""
    // instead of matching that null would produce a token that
    // requireManageToken's `reservation.guestEmail !== result.guestEmail`
    // check can never validate — a guest who books by phone only would get a
    // Cancel Reservation link that 403s forever. No manage token at all (the
    // client already treats it as optional) is correct here, not a broken one.
    it("does not return a manage token when no guestEmail is provided (phone-only booking)", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: true,
        reservation: { ...mockReservation, guestEmail: null, guestPhone: "555-0100" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          guestPhone: "555-0100",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.manageToken).toBeUndefined();
    });

    it("should return 400 without session ID", async () => {
      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        payload: {
          guestName: "John Doe",
        },
      });

      // Fastify schema validation returns 400 for missing required header
      expect(response.statusCode).toBe(400);
    });

    it("should return 410 for expired hold", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: false,
        refusal: { kind: "hold_expired" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          guestName: "John Doe",
        },
      });

      expect(response.statusCode).toBe(410);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Hold Expired");
      expect(body.detail).toBe("Hold has expired");
      // Wire pin (#10616): the whole 410 body, nothing dropped or added.
      expect(body).toEqual({
        type: "about:blank",
        title: "Hold Expired",
        status: 410,
        detail: "Hold has expired",
      });
    });

    it("should return 404 for nonexistent hold", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: false,
        refusal: { kind: "hold_not_found" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          guestName: "John Doe",
        },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
      expect(body.detail).toBe("Hold not found");
    });

    it("should return 403 for session ID mismatch", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: false,
        refusal: { kind: "hold_session_mismatch" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: {
          "x-session-id": "wrong-session",
        },
        payload: {
          guestName: "John Doe",
        },
      });

      expect(response.statusCode).toBe(403);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Forbidden");
    });

    it("should return 409 when slot no longer available", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: false,
        refusal: { kind: "unavailable", detail: "Time slot is no longer available" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: {
          "x-session-id": "session-abc",
        },
        payload: {
          guestName: "John Doe",
        },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Conflict");
    });

    it("returns 422 soft-limit when the confirm re-check reports a soft limit", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: false,
        refusal: {
          kind: "gate_rejected",
          rejection: { code: "soft-limit", limits: ["after_last_seating"] },
        },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe" },
      });

      expect(response.statusCode).toBe(422);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 422,
        title: "Soft Limit",
        code: "soft-limit",
        limits: ["after_last_seating"],
      });
    });

    // A supplied guestId must belong to the hold's venue, or staff of venue A
    // could link a booking to venue B's guest and read it back in the 201.
    it("returns 400 and confirms nothing when guestId belongs to another venue", async () => {
      vi.mocked(guestService.getById).mockResolvedValue({
        id: "guest-of-venue-B",
        venueId: "venue-B",
      } as Awaited<ReturnType<typeof guestService.getById>>);

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe", guestId: "guest-of-venue-B" },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body).detail).toBe("Unknown guest for this venue");
      expect(guestService.getById).toHaveBeenCalledWith("guest-of-venue-B");
      expect(confirmHold).not.toHaveBeenCalled();
    });

    it("returns 400 and confirms nothing when guestId does not exist", async () => {
      vi.mocked(guestService.getById).mockResolvedValue(null);

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe", guestId: "no-such-guest" },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body).detail).toBe("Unknown guest for this venue");
      expect(confirmHold).not.toHaveBeenCalled();
    });

    it("links a guestId that belongs to the hold's venue", async () => {
      vi.mocked(guestService.getById).mockResolvedValue({
        id: "guest-of-venue-123",
        venueId: "venue-123",
      } as Awaited<ReturnType<typeof guestService.getById>>);
      vi.mocked(confirmHold).mockResolvedValue({
        success: true,
        reservation: { ...mockReservation, guestId: "guest-of-venue-123" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe", guestId: "guest-of-venue-123" },
      });

      expect(response.statusCode).toBe(201);
      expect(confirmHold).toHaveBeenCalledWith(
        expect.objectContaining({
          guestDetails: { guestName: "John Doe", guestId: "guest-of-venue-123" },
          venueId: "venue-123",
        })
      );
    });
  });

  describe("rate limiting (#4487 shared subset)", () => {
    // Matches MAX_REQUESTS_PER_MINUTE in middleware/public-rate-limit.ts —
    // the same per-IP cap the /public/v1 sibling (public-holds.ts) enforces.
    const PUBLIC_CAP = 30;

    it("GET /:id carries the service-wide x-ratelimit-limit header", async () => {
      vi.mocked(holdService.getById).mockResolvedValue(null);

      const response = await authInject({
        method: "GET",
        url: HOLD_URL,
      });

      // The global 100/min onRequest limiter must stay attached (#4492 class:
      // a route-level config.rateLimit would silently replace it).
      expect(response.headers["x-ratelimit-limit"]).toBeDefined();
    });

    it("DELETE /:id carries the service-wide x-ratelimit-limit header", async () => {
      vi.mocked(holdService.release).mockResolvedValue(false);

      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: { "x-session-id": "session-abc" },
      });

      expect(response.headers["x-ratelimit-limit"]).toBeDefined();
    });

    it("POST /:id/confirm carries the service-wide x-ratelimit-limit header", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: false,
        refusal: { kind: "hold_not_found" },
      });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe" },
      });

      expect(response.headers["x-ratelimit-limit"]).toBeDefined();
    });

    it("enforces the per-IP public cap with 429 on GET, DELETE, and confirm", async () => {
      vi.mocked(holdService.getById).mockResolvedValue(null);

      // Exhaust the shared per-IP bucket (no venue slug in these URLs, so the
      // hook keys all three routes on the same ip:global bucket).
      for (let i = 0; i < PUBLIC_CAP; i++) {
        const warmup = await authInject({
          method: "GET",
          url: HOLD_URL,
        });
        expect(warmup.statusCode).toBe(404);
      }

      const limitedGet = await authInject({
        method: "GET",
        url: HOLD_URL,
      });
      expect(limitedGet.statusCode).toBe(429);
      expect(limitedGet.headers["retry-after"]).toBeDefined();

      const limitedDelete = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: { "x-session-id": "session-abc" },
      });
      expect(limitedDelete.statusCode).toBe(429);
      // The limiter must halt the request before the handler runs.
      expect(holdService.release).not.toHaveBeenCalled();

      const limitedConfirm = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe" },
      });
      expect(limitedConfirm.statusCode).toBe(429);
      expect(confirmHold).not.toHaveBeenCalled();
    });
  });

  // #10611: the wire contract the typed definitions must keep byte-for-byte.
  describe("wire contract pins (#10611)", () => {
    const CREATE_PAYLOAD = {
      venueId: "venue-123",
      date: "2024-02-15",
      time: "2024-02-15T18:00:00.000Z",
      partySize: 4,
    };

    it("create echoes the caller's x-session-id on the response", async () => {
      vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: mockHold });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: { "x-session-id": "session-abc" },
        payload: CREATE_PAYLOAD,
      });

      expect(response.statusCode).toBe(201);
      expect(response.headers["x-session-id"]).toBe("session-abc");
    });

    it("create keeps the per-route rate limit of 20 a minute", async () => {
      vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: mockHold });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        headers: { "x-session-id": "session-abc" },
        payload: CREATE_PAYLOAD,
      });

      expect(response.headers["x-ratelimit-limit"]).toBe("20");
    });

    it("create drops a column the contract does not list", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: true,
        hold: { ...mockHold, internalNote: "never on the wire" } as typeof mockHold,
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        payload: CREATE_PAYLOAD,
      });

      expect(JSON.parse(response.body)).toEqual({ data: mockHold });
    });

    it("create answers 422 with a problem body when the party does not fit", async () => {
      vi.mocked(holdService.create).mockResolvedValue({
        success: false,
        refusal: { kind: "party_does_not_fit", detail: "Party does not fit at any table" },
      });

      const response = await authInject({
        method: "POST",
        url: HOLDS_URL,
        payload: CREATE_PAYLOAD,
      });

      expect(response.statusCode).toBe(422);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 422,
        detail: "Party does not fit at any table",
      });
    });

    it("release answers exactly { success: true }", async () => {
      vi.mocked(holdService.release).mockResolvedValue(true);

      const response = await authInject({
        method: "DELETE",
        url: HOLD_URL,
        headers: { "x-session-id": "session-abc" },
      });

      expect(JSON.parse(response.body)).toEqual({ success: true });
    });

    it("confirm answers 201 with data and manageToken only", async () => {
      vi.mocked(confirmHold).mockResolvedValue({ success: true, reservation: mockReservation });

      const response = await authInject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe", guestEmail: "john@example.com" },
      });

      const body = JSON.parse(response.body);
      expect(Object.keys(body).sort()).toEqual(["data", "manageToken"]);
      expect(body.data).toEqual(mockReservation);
    });

    it("a non-venue-member gets a 403 problem body on GET", async () => {
      const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
      const scoped = await buildApp({
        logger: false,
        venueMembershipLookup: lookup,
        services: { holdService },
      });
      await scoped.ready();
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|staff-member",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000),
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await scoped.inject({
        method: "GET",
        url: HOLD_URL,
        headers: { authorization: "Bearer staff-token" },
      });
      await scoped.close();

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toMatchObject({ status: 403, title: "Forbidden" });
    });
  });

  // #4487: /api/v1/holds is the STAFF surface. This service's own CLAUDE.md
  // contract is "all /api/v1/* routes require a JWT except /api/v1/availability",
  // and holds was silently exempt — the live public booking widget called it
  // anonymously. The widget now uses the hardened /public/v1/venues/:slug/holds
  // routes (server-side slug resolution + per-IP active-hold cap), so every
  // route here is authenticated.
  describe("auth enforcement (#4487)", () => {
    it("returns 401 for anonymous POST /v1/holds", async () => {
      const response = await app.inject({
        method: "POST",
        url: HOLDS_URL,
        payload: {
          venueId: "venue-123",
          date: "2024-02-15",
          time: "2024-02-15T18:00:00.000Z",
          partySize: 4,
        },
      });

      expect(response.statusCode).toBe(401);
      expect(holdService.create).not.toHaveBeenCalled();
    });

    it("returns 401 for anonymous GET /v1/holds/:id", async () => {
      const response = await app.inject({ method: "GET", url: HOLD_URL });

      expect(response.statusCode).toBe(401);
      expect(holdService.getById).not.toHaveBeenCalled();
    });

    it("returns 401 for anonymous DELETE /v1/holds/:id", async () => {
      const response = await app.inject({
        method: "DELETE",
        url: HOLD_URL,
        headers: { "x-session-id": "session-abc" },
      });

      expect(response.statusCode).toBe(401);
      expect(holdService.release).not.toHaveBeenCalled();
    });

    it("returns 401 for anonymous POST /v1/holds/:id/confirm", async () => {
      const response = await app.inject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "session-abc" },
        payload: { guestName: "John Doe" },
      });

      expect(response.statusCode).toBe(401);
      expect(confirmHold).not.toHaveBeenCalled();
    });
  });

  // Staff holds are scoped to the hold's own venue (ADR-020): any signed-in
  // user used to be able to create holds at any venue (blocking inventory and
  // reading venue-B slot state via 409 vs 201) and read any hold by id.
  // The auth-bypass identity used above is a platform admin, which
  // requireVenueAccess waves through, so these tests sign in as a non-admin.
  describe("venue membership", () => {
    const NON_ADMIN_SUB = "auth0|staff-member";
    const CREATE_PAYLOAD = {
      venueId: "venue-123",
      date: "2024-02-15",
      time: "2024-02-15T18:00:00.000Z",
      partySize: 4,
    };
    const CONFIRM_PAYLOAD = { guestName: "John Doe", guestEmail: "john@example.com" };

    // The membership lookup is baked in at construction, so there is one app
    // per answer (member / non-member), built on first use and shared by the
    // tests that need it. Each lookup is a mock cleared per test by the outer
    // beforeEach, and each test sends at most 3 requests (far under the
    // global rate-limit cap).
    const scopedApps = new Map<
      boolean,
      { app: FastifyInstance; lookup: ReturnType<typeof vi.fn<VenueMembershipLookup>> }
    >();
    let lookup: ReturnType<typeof vi.fn<VenueMembershipLookup>>;

    afterAll(async () => {
      await Promise.all([...scopedApps.values()].map((entry) => entry.app.close()));
    });

    /** Returns an app whose membership lookup answers `isMember` for every venue. */
    const buildScopedApp = async (isMember: boolean) => {
      const cached = scopedApps.get(isMember);
      if (cached) {
        lookup = cached.lookup;
        return cached.app;
      }
      lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(isMember);
      const scopedApp = await buildApp({
        logger: false,
        venueMembershipLookup: lookup,
        services: { holdService },
      });
      await scopedApp.ready();
      scopedApps.set(isMember, { app: scopedApp, lookup });
      return scopedApp;
    };

    /** Injects as a signed-in, non-admin user (no `admin` permission). */
    const staffInject = (target: FastifyInstance, options: InjectOptions) => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: NON_ADMIN_SUB,
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000),
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      return target.inject({
        ...options,
        headers: { authorization: "Bearer staff-token", ...options.headers },
      });
    };

    describe("non-member", () => {
      it("POST /v1/holds returns 403 and creates nothing", async () => {
        const target = await buildScopedApp(false);

        const response = await staffInject(target, {
          method: "POST",
          url: HOLDS_URL,
          payload: CREATE_PAYLOAD,
        });

        expect(response.statusCode).toBe(403);
        expect(lookup).toHaveBeenCalledWith(NON_ADMIN_SUB, "venue-123");
        expect(holdService.create).not.toHaveBeenCalled();
      });

      it("GET /v1/holds/:id returns 403 without reading the hold", async () => {
        const target = await buildScopedApp(false);

        const response = await staffInject(target, { method: "GET", url: HOLD_URL });

        expect(response.statusCode).toBe(403);
        expect(holdService.getVenueId).toHaveBeenCalledWith("hold-123");
        expect(lookup).toHaveBeenCalledWith(NON_ADMIN_SUB, "venue-123");
        expect(holdService.getById).not.toHaveBeenCalled();
      });

      it("DELETE /v1/holds/:id returns 403 without releasing", async () => {
        const target = await buildScopedApp(false);

        const response = await staffInject(target, {
          method: "DELETE",
          url: HOLD_URL,
          headers: { "x-session-id": "session-abc" },
        });

        expect(response.statusCode).toBe(403);
        expect(holdService.release).not.toHaveBeenCalled();
      });

      it("POST /v1/holds/:id/confirm returns 403 without confirming", async () => {
        const target = await buildScopedApp(false);

        const response = await staffInject(target, {
          method: "POST",
          url: CONFIRM_URL,
          headers: { "x-session-id": "session-abc" },
          payload: CONFIRM_PAYLOAD,
        });

        expect(response.statusCode).toBe(403);
        expect(confirmHold).not.toHaveBeenCalled();
      });
    });

    describe("unknown hold", () => {
      it("returns 403 (not 404) to a non-admin so existence does not leak", async () => {
        vi.mocked(holdService.getVenueId).mockResolvedValue(null);
        const target = await buildScopedApp(true);

        const get = await staffInject(target, { method: "GET", url: HOLD_URL });
        const del = await staffInject(target, {
          method: "DELETE",
          url: HOLD_URL,
          headers: { "x-session-id": "session-abc" },
        });
        const confirm = await staffInject(target, {
          method: "POST",
          url: CONFIRM_URL,
          headers: { "x-session-id": "session-abc" },
          payload: CONFIRM_PAYLOAD,
        });

        expect([get.statusCode, del.statusCode, confirm.statusCode]).toEqual([403, 403, 403]);
        expect(lookup).not.toHaveBeenCalled();
        expect(holdService.getById).not.toHaveBeenCalled();
        expect(holdService.release).not.toHaveBeenCalled();
        expect(confirmHold).not.toHaveBeenCalled();
      });

      it("still returns 404 to a platform admin", async () => {
        vi.mocked(holdService.getVenueId).mockResolvedValue(null);
        vi.mocked(holdService.getById).mockResolvedValue(null);
        vi.mocked(holdService.release).mockResolvedValue(false);

        const get = await authInject({ method: "GET", url: HOLD_URL });
        const del = await authInject({
          method: "DELETE",
          url: HOLD_URL,
          headers: { "x-session-id": "session-abc" },
        });
        const confirm = await authInject({
          method: "POST",
          url: CONFIRM_URL,
          headers: { "x-session-id": "session-abc" },
          payload: CONFIRM_PAYLOAD,
        });

        expect([get.statusCode, del.statusCode, confirm.statusCode]).toEqual([404, 404, 404]);
        expect(confirmHold).not.toHaveBeenCalled();
      });
    });

    describe("member", () => {
      it("POST /v1/holds creates the hold", async () => {
        vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: mockHold });
        const target = await buildScopedApp(true);

        const response = await staffInject(target, {
          method: "POST",
          url: HOLDS_URL,
          headers: { "x-session-id": "session-abc" },
          payload: CREATE_PAYLOAD,
        });

        expect(response.statusCode).toBe(201);
        expect(holdService.create).toHaveBeenCalledWith(CREATE_PAYLOAD, "session-abc");
      });

      it("GET /v1/holds/:id returns the hold", async () => {
        vi.mocked(holdService.getById).mockResolvedValue(mockHold);
        const target = await buildScopedApp(true);

        const response = await staffInject(target, { method: "GET", url: HOLD_URL });

        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body).data).toEqual(mockHold);
      });

      it("DELETE /v1/holds/:id still enforces the session check", async () => {
        vi.mocked(holdService.release).mockResolvedValue(false);
        const target = await buildScopedApp(true);

        const response = await staffInject(target, {
          method: "DELETE",
          url: HOLD_URL,
          headers: { "x-session-id": "wrong-session" },
        });

        expect(response.statusCode).toBe(404);
        expect(holdService.release).toHaveBeenCalledWith("hold-123", "wrong-session");
      });

      it("POST /v1/holds/:id/confirm still enforces the session check", async () => {
        vi.mocked(confirmHold).mockResolvedValue({
          success: false,
          refusal: { kind: "hold_session_mismatch" },
        });
        const target = await buildScopedApp(true);

        const response = await staffInject(target, {
          method: "POST",
          url: CONFIRM_URL,
          headers: { "x-session-id": "wrong-session" },
          payload: CONFIRM_PAYLOAD,
        });

        expect(response.statusCode).toBe(403);
        expect(confirmHold).toHaveBeenCalledWith(
          expect.objectContaining({ holdId: "hold-123", sessionId: "wrong-session" })
        );
      });

      it("POST /v1/holds/:id/confirm records the signed-in user as the staff actor", async () => {
        vi.mocked(confirmHold).mockResolvedValue({ success: true, reservation: mockReservation });
        const target = await buildScopedApp(true);

        await staffInject(target, {
          method: "POST",
          url: CONFIRM_URL,
          headers: { "x-session-id": "session-abc" },
          payload: CONFIRM_PAYLOAD,
        });

        expect(confirmHold).toHaveBeenCalledWith(
          expect.objectContaining({ actor: { type: "staff", id: NON_ADMIN_SUB } })
        );
      });

      it("POST /v1/holds/:id/confirm runs inside the hold's venue context", async () => {
        let venueInContext: string | null = null;
        vi.mocked(confirmHold).mockImplementation(async () => {
          venueInContext = getCurrentVenueId();
          return { success: true, reservation: mockReservation };
        });
        const target = await buildScopedApp(true);

        const response = await staffInject(target, {
          method: "POST",
          url: CONFIRM_URL,
          headers: { "x-session-id": "session-abc" },
          payload: CONFIRM_PAYLOAD,
        });

        expect(response.statusCode).toBe(201);
        expect(venueInContext).toBe("venue-123");
        expect(confirmHold).toHaveBeenCalledWith(
          expect.objectContaining({ holdId: "hold-123", venueId: "venue-123" })
        );
      });
    });
  });
});
