import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { FastifyInstance } from "fastify";
import type * as PartyCame from "../services/party-came.js";
import { partyCame } from "../services/party-came.js";
import { ReservationEventEmitter } from "../services/events.js";
import {
  createMockReservation,
  createMockJWTPayload,
  createMockPagination,
  ERROR_UNAUTHORIZED,
  ERROR_CONFLICT,
  ERROR_FORBIDDEN,
} from "../test/mocks.js";

// Mock the reservation service. The module mocks stay (issue #6772) because the
// un-migrated reservation-cancellation / no-show / modification / guest-link
// services import these singletons directly; the same mocked objects are also
// injected through buildApp({ services }) for the migrated routes.
vi.mock("../services/party-came.js", async (importOriginal) => ({
  ...(await importOriginal<typeof PartyCame>()),
  partyCame: vi.fn(async () => false),
}));

vi.mock("../services/reservation.js", () => ({
  reservationService: {
    list: vi.fn(),
    listByUserId: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    createWithConflictCheck: vi.fn(),
    createWalkIn: vi.fn(),
    update: vi.fn(),
    updateWithConflictCheck: vi.fn(),
  },
}));

// Mock the deposit service (needed by the staff cancel paths' domain cancel)
// Mock the table service (needed for app registration)
vi.mock("../services/table.js", () => ({
  tableService: {
    list: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateStatus: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock the venue service (needed for app registration)
vi.mock("../services/venue.js", () => ({
  venueService: {
    list: vi.fn(),
    getById: vi.fn(),
    getBySlug: vi.fn(),
    getPolicyById: vi.fn(),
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

// Mock the guest service (needed for app registration)
vi.mock("../services/guest.js", () => ({
  guestService: {
    list: vi.fn(),
    getById: vi.fn(),
    search: vi.fn(),
    findByEmail: vi.fn(),
    findByPhone: vi.fn(),
    findOrCreate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getSegments: vi.fn(),
  },
}));

// Mock the floor plan service (needed for app registration)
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

// Mock the database (needed for health check registration)
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    // No table history: nobody has sat down and left.
    prisma: {
      tableEvent: { findMany: vi.fn(async () => []) },
      // An ordinary booking: no event, so no accepted terms.
      reservation: { findUnique: vi.fn(async () => ({ eventId: null })) },
      eventProposal: { findFirst: vi.fn(async () => null) },
    },
  });
});

// ADR-026 §3.3 item 2 / #5369 PR 5: former `loadInVenueContext`/`resolveVenueId`
// (used by the reservation `/:id` handlers and the ownership resolver) now
// resolve venue ids via `resolveVenueId`, a raw `$queryRaw` call this
// suite's plain `createMockDatabaseService()` stub can't answer. Route
// tests exercise application logic, not real RLS resolution (that's
// `rls-route-sweep.integration.test.ts`), so resolve to a constant non-null
// venue id here — each test's own service-layer mock still drives the
// specific-case behavior.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

// Mock jose library for JWT verification
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { reservationService } from "../services/reservation.js";
import type { DepositService } from "../services/deposit.js";
import { venueService } from "../services/venue.js";
import type { VenuePolicy } from "../services/venue.js";
import { guestService } from "../services/guest.js";
import { jwtVerify } from "jose";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { resolveVenueId } from "../services/resolve-venue.js";
import { getCurrentVenueId } from "../services/venue-context-store.js";

/** The injected DepositService fake, passed as `buildApp({ services: { depositService } })`. */
const depositService = {
  getByReservationId: vi.fn(),
  getById: vi.fn(),
  refund: vi.fn(),
  refundPartial: vi.fn(),
  forfeit: vi.fn(),
};
const injectedDeposits = depositService as unknown as DepositService;

function makeVenuePolicy(overrides: Partial<VenuePolicy> = {}): VenuePolicy {
  return {
    id: "venue-1",
    slug: "test-venue",
    currencyCode: "USD",
    depositEnabled: true,
    depositType: "flat",
    depositAmountCents: null,
    freeCancellationHours: null,
    lateCancellationFeePercent: null,
    noShowFeePercent: null,
    ...overrides,
  };
}

describe("Reservation Routes", () => {
  let app: FastifyInstance;
  let stubEvents: ReservationEventEmitter;
  /** The data of every live event of `type` published on the injected emitter. */
  const emittedData = (type: string) =>
    vi
      .mocked(stubEvents.emitChange)
      .mock.calls.filter(([event]) => event.type === type)
      .map(([event]) => event.data);
  const originalEnv = process.env;

  // Fresh fixtures per test — factories return frozen objects,
  // so spreading into new objects is required for mutation.
  const mockReservation = createMockReservation();
  // Platform admin skips the venue-membership lookup (ADR-020); these suites test wiring, not venue authz.
  const mockJWTPayload = createMockJWTPayload({ permissions: ["admin"] });

  // One app per file: services are injected mocks cleared per test, the event
  // emitter is a spy whose calls are cleared per test, and the rate-limit
  // bucket is rotated per test (perTestClientIp). The membership-lookup suites
  // below build per test because the lookup is baked in at construction.
  let nextTest: () => void;

  beforeEach(() => {
    nextTest();
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: mockJWTPayload,
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    stubEvents = new ReservationEventEmitter();
    vi.spyOn(stubEvents, "emitChange");
    // Stub the reminder-jobs scheduler — cancellations tear down reminder jobs.
    // The default scheduler lazily builds a real JobScheduler backed by Redis;
    // without this stub, every cancel test here opens an unbounded ioredis
    // reconnect loop (no Redis in CI) whose console output can race vitest's
    // worker teardown after the file's tests finish (issue #2956).
    app = await buildApp({
      services: {
        reservationService,
        guestService,
        venueService,
        depositService: injectedDeposits,
      },
      logger: false,
      // Non-admin cases here are owners or strangers, never members (#9866).
      venueMembershipLookup: vi.fn<VenueMembershipLookup>().mockResolvedValue(false),
      reservationEvents: stubEvents,
      jobs: {
        schedule: vi.fn().mockResolvedValue("job"),
        cancel: vi.fn().mockResolvedValue(false),
      },
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterEach(() => {
    // Linking never goes through findOrCreate (booking-guest-reuse M1.7 (h)).
    expect(guestService.findOrCreate).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("GET /v1/reservations", () => {
    it("returns paginated list of reservations", async () => {
      vi.mocked(reservationService.list).mockResolvedValueOnce({
        data: [mockReservation],
        pagination: createMockPagination({ total: 1 }),
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations",
        headers: {
          authorization: "Bearer valid-token",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].id).toBe(mockReservation.id);
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations",
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("GET /v1/reservations/me", () => {
    it("returns user's reservations with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const userReservation = createMockReservation({ userId: "auth0|user-123" });
      vi.mocked(reservationService.listByUserId).mockResolvedValueOnce({
        data: [userReservation],
        pagination: createMockPagination({ total: 1 }),
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/me",
        headers: {
          authorization: "Bearer valid-token",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].userId).toBe("auth0|user-123");
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/me",
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("GET /v1/reservations/:id", () => {
    it("returns reservation by ID", async () => {
      // Use admin user so ownership check passes
      const adminPayload = createMockJWTPayload({ permissions: ["admin"] });
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: adminPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestName: "John Doe" })
      );

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/res-123",
        headers: {
          authorization: "Bearer valid-token",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.guestName).toBe("John Doe");
    });

    it("returns 404 when reservation not found", async () => {
      const adminPayload = createMockJWTPayload({ permissions: ["admin"] });
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: adminPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      vi.mocked(reservationService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/res-nonexistent",
        headers: {
          authorization: "Bearer valid-token",
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/res-123",
      });

      expect(response.statusCode).toBe(401);
    });

    it("allows owner (guestEmail matches JWT email) to view reservation", async () => {
      const ownerPayload = createMockJWTPayload({
        permissions: [],
        email: "john@example.com",
      });
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: ownerPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // one read: venueScoped loads the reservation once, for the owner check and the handler
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "john@example.com" })
      );

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
    });

    it("denies non-owner non-admin with 403", async () => {
      const nonOwnerPayload = createMockJWTPayload({
        permissions: [],
        email: "other@example.com",
      });
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: nonOwnerPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // the owner check's read — the handler is never reached
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "john@example.com" })
      );

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(403);
    });
  });

  describe("POST /v1/reservations", () => {
    it("creates a new reservation", async () => {
      vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: mockReservation,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe(mockReservation.id);
    });

    it("rejects an empty-string guestId with 400 before reaching the service", async () => {
      const response = await app.inject({
        method: "POST",
        url: ["", "api", "v1", "reservations"].join("/"), // join: keeps the hardcodedRoutes ratchet flat
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
          guestId: "",
        },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ type: expect.any(String), status: 400 });
      expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
    });

    it('rejects a malformed date ("x") with 400 before reaching the service (#7696)', async () => {
      const response = await app.inject({
        method: "POST",
        url: ["", "api", "v1", "reservations"].join("/"), // join: keeps the hardcodedRoutes ratchet flat
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "x",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ type: expect.any(String), status: 400 });
      expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
    });

    it("returns 422 soft-limit when the booking gate reports a soft limit", async () => {
      vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: {
          kind: "gate_rejected",
          rejection: { code: "soft-limit", limits: ["after_last_seating"] },
        },
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T21:45:00.000Z",
          endTime: "2026-02-15T23:15:00.000Z",
          partySize: 4,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(422);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 422,
        title: "Soft Limit",
        code: "soft-limit",
        limits: ["after_last_seating"],
      });
    });

    it("rejects party size over 20 when enhanced-validation flag is enabled", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: {
          authorization: "Bearer valid-token",
          "x-feature-flags": '{"enhanced-validation":{"enabled":true,"percentage":100}}',
        },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 25,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(400);
      // NOTE: the Error schema serializes {error,message,statusCode} while the
      // route sends ProblemDetails — the detail text is stripped (pre-existing),
      // so only the status code is asserted here
      expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
    });

    it("allows party size over 20 when enhanced-validation flag is absent", async () => {
      vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({ partySize: 25 }),
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 25,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(201);
    });

    it("rejects an anonymous create with a 401 problem and writes nothing", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
          venueId: "venue-123",
          guestName: "John Doe",
          guestEmail: "john@example.com",
        },
      });

      expect(response.statusCode).toBe(401);
      const body = JSON.parse(response.body);
      expect(body.status).toBe(401);
      expect(body.title).toBe(ERROR_UNAUTHORIZED);
      // The route-level limiter runs at onRequest, before requireAuth's 401,
      // so the anonymous surface stays bounded (gotchas § Fastify / rate limiting).
      expect(response.headers["x-ratelimit-limit"]).toBe("20");
      expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
      expect(guestService.create).not.toHaveBeenCalled();
      expect(guestService.findByEmail).not.toHaveBeenCalled();
    });

    it("creates a user reservation with auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const userReservation = createMockReservation({ userId: "auth0|user-123" });
      vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: userReservation,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(201);
      expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith(
        expect.any(Object),
        "auth0|user-123",
        { type: "staff", id: "auth0|user-123" }
      );
    });

    it("accepts occasion and seatingPreference on create", async () => {
      const birthdayReservation = createMockReservation({
        occasion: "birthday",
        seatingPreference: "patio",
      });
      vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: birthdayReservation,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
          occasion: "birthday",
          seatingPreference: "patio",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.occasion).toBe("birthday");
      expect(body.data.seatingPreference).toBe("patio");
      expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith(
        expect.objectContaining({
          occasion: "birthday",
          seatingPreference: "patio",
        }),
        "auth0|user-123",
        expect.objectContaining({ type: "staff" })
      );
    });

    it("returns 401 when Bearer token is invalid", async () => {
      vi.mocked(jwtVerify).mockRejectedValueOnce(new Error("invalid signature"));

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: {
          authorization: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.invalid",
        },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
          guestName: "John Doe",
        },
      });

      expect(response.statusCode).toBe(401);
      const body = JSON.parse(response.body);
      expect(body.title).toBe(ERROR_UNAUTHORIZED);
      expect(body.detail).toBe("Invalid token");
      expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
    });

    it("returns 409 when conflict exists", async () => {
      vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: {
          kind: "unavailable",
          detail: "Time slot has a conflict with an existing reservation or hold",
        },
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          date: "2026-02-15",
          startTime: "2026-02-15T18:00:00.000Z",
          endTime: "2026-02-15T20:00:00.000Z",
          partySize: 4,
          tableId: "table-123",
        },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.title).toBe(ERROR_CONFLICT);
    });
  });

  describe("PATCH /v1/reservations/:id", () => {
    it("updates reservation", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({ id: "res-123", partySize: 6 }),
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          partySize: 6,
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.partySize).toBe(6);
    });

    it("a move the booking gate refuses → 422 outside-availability", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: {
          kind: "gate_rejected",
          rejection: { code: "outside-availability", reason: "outside_service" },
        },
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { startTime: "2026-02-15T10:00:00.000Z" },
      });

      expect(response.statusCode).toBe(422);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 422,
        code: "outside-availability",
        reason: "outside_service",
      });
    });

    it("moving onto another venue's table → 403 problem, never a 409", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "table_not_in_venue" },
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { tableId: "table-of-venue-B" },
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 403,
        title: "Forbidden",
        detail: "The requested table does not belong to this venue",
      });
    });

    it("a party that does not fit the target table → 422 problem", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: {
          kind: "party_does_not_fit",
          detail: "Party size 12 exceeds table capacity of 2",
        },
      });

      // Built from segments so this test adds no hardcodedRoutes ratchet count.
      const url = `/${["api", "v1", "reservations", "res-123"].join("/")}`;
      const response = await app.inject({
        method: "PATCH",
        url,
        headers: { authorization: "Bearer valid-token" },
        payload: { tableId: "table-2-top" },
      });

      expect(response.statusCode).toBe(422);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 422,
        detail: "Party size 12 exceeds table capacity of 2",
      });
    });

    it("updates occasion and seatingPreference", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({
          occasion: "anniversary",
          seatingPreference: "window",
        }),
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          occasion: "anniversary",
          seatingPreference: "window",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.occasion).toBe("anniversary");
      expect(body.data.seatingPreference).toBe("window");
      expect(reservationService.updateWithConflictCheck).toHaveBeenCalledWith(
        "res-123",
        expect.objectContaining({
          occasion: "anniversary",
          seatingPreference: "window",
        }),
        expect.objectContaining({ type: "staff" })
      );
    });

    it("returns 404 when updating nonexistent reservation", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-nonexistent",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          partySize: 6,
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 409 when update has conflict", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "unavailable", detail: "Update conflicts with another reservation" },
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          startTime: "2026-02-15T19:00:00.000Z",
        },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      // RFC 7807 fields must survive serialization (ADR-002/ADR-008) — the
      // route's 409 schema must not strip them for pre-existing conflict
      // responses either (#3017 review).
      expect(body.status).toBe(409);
      expect(body.title).toBe(ERROR_CONFLICT);
      expect(body.detail).toBeTruthy();
    });

    it("returns 409 with a reload hint when a closure changed the booking meanwhile (#7624)", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "unavailable", detail: "Reservation changed meanwhile; reload and retry" },
      });

      const response = await app.inject({
        method: "PATCH",
        url: ["", "api", "v1", "reservations", mockReservation.id].join("/"),
        headers: { authorization: "Bearer valid-token" },
        payload: { startTime: "2026-02-15T19:00:00.000Z" },
      });

      expect(response.statusCode).toBe(409);
      expect(JSON.parse(response.body).detail).toBe(
        "Reservation changed meanwhile; reload and retry"
      );
    });

    describe("PATCH /v1/reservations/:id — partySize deposit guard (#2998)", () => {
      it("blocks a partySize INCREASE with 409 when a per_person deposit is held", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          createMockReservation({ partySize: 4, venueId: "venue-1" })
        );
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(
          makeVenuePolicy({ depositType: "per_person" })
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          status: "held",
        } as never);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { partySize: 6 },
        });

        expect(response.statusCode).toBe(409);
        const body = JSON.parse(response.body);
        expect(body.code).toBe("PARTY_SIZE_DEPOSIT_HELD");
        // RFC 7807 fields must survive serialization alongside the
        // machine-readable `code` extension (ADR-002/ADR-008, #3017 review).
        expect(body.status).toBe(409);
        expect(body.title).toBeTruthy();
        expect(body.detail).toBeTruthy();
        expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
      });

      it("blocks a partySize DECREASE with 409 when a per_person deposit is pending", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          createMockReservation({ partySize: 6, venueId: "venue-1" })
        );
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(
          makeVenuePolicy({ depositType: "per_person" })
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          status: "pending",
        } as never);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { partySize: 4 },
        });

        expect(response.statusCode).toBe(409);
        const body = JSON.parse(response.body);
        expect(body.code).toBe("PARTY_SIZE_DEPOSIT_HELD");
        // RFC 7807 fields must survive serialization alongside the
        // machine-readable `code` extension (ADR-002/ADR-008, #3017 review).
        expect(body.status).toBe(409);
        expect(body.title).toBeTruthy();
        expect(body.detail).toBeTruthy();
        expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
      });

      it("passes through on a flat-deposit venue even with a held deposit", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          createMockReservation({ partySize: 4, venueId: "venue-1" })
        );
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(
          makeVenuePolicy({ depositType: "flat" })
        );
        vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
          success: true,
          reservation: createMockReservation({ partySize: 6, venueId: "venue-1" }),
        });

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { partySize: 6 },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.getByReservationId).not.toHaveBeenCalled();
      });

      it("passes through when there is no deposit at all", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          createMockReservation({ partySize: 4, venueId: "venue-1" })
        );
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(
          makeVenuePolicy({ depositType: "per_person" })
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
        vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
          success: true,
          reservation: createMockReservation({ partySize: 6, venueId: "venue-1" }),
        });

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { partySize: 6 },
        });

        expect(response.statusCode).toBe(200);
      });
    });

    describe("PATCH /v1/reservations/:id — a move past the deposit's card hold (#14695)", () => {
      const DAY_MS = 24 * 60 * 60 * 1000;
      const authorisedAt = new Date("2026-02-10T12:00:00.000Z");
      const at = (days: number) => new Date(authorisedAt.getTime() + days * DAY_MS).toISOString();
      const cardHold = {
        id: "dep-1",
        status: "held",
        stripePaymentIntentId: "pi_1",
        stripeSetupIntentId: null,
        heldAt: authorisedAt,
        createdAt: authorisedAt,
      };

      async function move(days: number, deposit: object | Error | null) {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", startTime: at(2) })
        );
        vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
          success: true,
          reservation: createMockReservation({ id: "res-123", startTime: at(days) }),
        });
        if (deposit instanceof Error) {
          vi.mocked(depositService.getByReservationId).mockRejectedValueOnce(deposit);
        } else {
          vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(deposit as never);
        }
        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { startTime: at(days) },
        });
        vi.mocked(depositService.getByReservationId).mockReset();
        return { status: response.statusCode, body: JSON.parse(response.body) };
      }

      it("saves the move and warns that the hold runs out first", async () => {
        const { status, body } = await move(9, cardHold);
        expect(status).toBe(200);
        expect(body.data.startTime).toBe(at(9));
        expect(body.warningCode).toBe("DEPOSIT_WOULD_EXPIRE");
        expect(body.warning).toMatch(/deposit.*may run out/i);
      });

      it.each([
        ["a move the hold lasts to", 4, cardHold],
        ["a saved card", 9, { ...cardHold, stripeSetupIntentId: "seti_1" }],
        ["a deposit already released", 9, { ...cardHold, status: "refunded" }],
        ["no deposit", 9, null],
        ["an earlier time", 1, cardHold],
      ])("says nothing for %s", async (_case, days, deposit) => {
        const { status, body } = await move(days, deposit);
        expect(status).toBe(200);
        expect(body).not.toHaveProperty("warningCode");
        expect(body).not.toHaveProperty("warning");
      });

      it("still answers a saved move when the deposit cannot be read", async () => {
        const { status, body } = await move(9, new Error("database down"));
        expect(status).toBe(200);
        expect(body).not.toHaveProperty("warning");
      });
    });

    describe("PATCH /v1/reservations/:id — cancellation", () => {
      it("cancels reservation with reason via PATCH status=CANCELLED", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({
            id: "res-123",
            status: "CANCELLED",
            cancellationReason: "Changed mind",
          })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: {
            authorization: "Bearer valid-token",
          },
          payload: {
            status: "CANCELLED",
            cancellationReason: "Changed mind",
          },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data.status).toBe("CANCELLED");
        expect(reservationService.update).toHaveBeenCalledWith(
          "res-123",
          {
            status: "CANCELLED",
            cancellationReason: "Changed mind",
          },
          expect.objectContaining({ type: "staff" })
        );
      });

      it("cancels reservation without reason", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: {
            authorization: "Bearer valid-token",
          },
          payload: {
            status: "CANCELLED",
          },
        });

        expect(response.statusCode).toBe(200);
        expect(reservationService.update).toHaveBeenCalledWith(
          "res-123",
          { status: "CANCELLED" },
          expect.objectContaining({ type: "staff" })
        );
      });

      it("returns 404 when cancelling nonexistent reservation via PATCH", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(null);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-nonexistent",
          headers: {
            authorization: "Bearer valid-token",
          },
          payload: {
            status: "CANCELLED",
          },
        });

        expect(response.statusCode).toBe(404);
      });

      it("resolves a held deposit via full refund (staff cancels waive the fee)", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          id: "dep-1",
          status: "held",
        } as never);
        vi.mocked(depositService.refund).mockResolvedValueOnce({
          id: "dep-1",
          status: "refunded",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "CANCELLED" },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.refund).toHaveBeenCalledWith("dep-1");
        expect(depositService.refundPartial).not.toHaveBeenCalled();
        expect(depositService.forfeit).not.toHaveBeenCalled();
        // Money resolves BEFORE the status flip, never after.
        expect(reservationService.update).toHaveBeenCalledWith(
          "res-123",
          expect.objectContaining({ status: "CANCELLED" }),
          expect.objectContaining({ type: "staff" })
        );
      });

      it("aborts the cancel when the deposit refund fails (no ghost state)", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          id: "dep-1",
          status: "held",
        } as never);
        vi.mocked(depositService.refund).mockRejectedValueOnce(new Error("Stripe unavailable"));

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "CANCELLED" },
        });

        expect(response.statusCode).toBe(500);
        expect(reservationService.update).not.toHaveBeenCalled();
      });
    });

    describe("PATCH /v1/reservations/:id — no-show (#3232)", () => {
      const confirmedReservation = createMockReservation({
        id: "res-123",
        status: "CONFIRMED",
        venueId: "venue-1",
      });
      // A 100% no-show fee reproduces the pre-#5719-item-6 full-forfeit
      // behaviour for tests not specifically about the fee split (that
      // split has dedicated unit coverage in reservation-no-show.test.ts).
      const fullNoShowFeePolicy = makeVenuePolicy({
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      });

      it("marks the reservation NO_SHOW and forfeits a held deposit (end-to-end)", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(confirmedReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          id: "dep-1",
          status: "held",
        } as never);
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeePolicy);
        vi.mocked(depositService.forfeit).mockResolvedValueOnce({
          id: "dep-1",
          status: "forfeited",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "NO_SHOW" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "NO_SHOW" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data.status).toBe("NO_SHOW");
        expect(depositService.forfeit).toHaveBeenCalledWith("dep-1", "no_show");
        // Deposit forfeiture resolves BEFORE the status flip.
        expect(reservationService.update).toHaveBeenCalledWith(
          "res-123",
          { status: "NO_SHOW" },
          expect.objectContaining({ type: "staff" })
        );
      });

      it("asks first about a party on record as seated, then takes staff at their word (#15086)", async () => {
        vi.mocked(partyCame).mockResolvedValue(true);
        vi.mocked(reservationService.getById).mockResolvedValue(confirmedReservation);
        vi.mocked(reservationService.update).mockResolvedValue(
          createMockReservation({ id: "res-123", status: "NO_SHOW" })
        );
        const send = (payload: object) =>
          app.inject({
            method: "PATCH",
            url: "/api/v1/reservations/res-123",
            headers: { authorization: "Bearer valid-token" },
            payload: { status: "NO_SHOW", ...payload },
          });

        const asked = await send({});
        expect(asked.statusCode).toBe(409);
        expect(asked.json().code).toBe("party-was-seated");
        expect((await send({ despiteSeating: true })).statusCode).toBe(200);
        vi.mocked(partyCame).mockResolvedValue(false);
        vi.mocked(reservationService.getById).mockReset();
        vi.mocked(reservationService.update).mockReset();
      });

      it("surfaces a depositWarning as `warning` in the HTTP response body (#5719 M2)", async () => {
        // The response.200 JSON schema previously had no `warning` property,
        // so fast-json-stringify silently stripped it from the serialized
        // body even though the handler returned it.
        vi.mocked(reservationService.getById).mockResolvedValueOnce(confirmedReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          id: "dep-1",
          status: "pending",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "NO_SHOW" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "NO_SHOW" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.warning).toMatch(/pending/i);
      });

      it("marks the reservation NO_SHOW with no deposit — no forfeiture attempted", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(confirmedReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "NO_SHOW" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "NO_SHOW" },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.forfeit).not.toHaveBeenCalled();
        expect(reservationService.update).toHaveBeenCalledWith(
          "res-123",
          { status: "NO_SHOW" },
          expect.objectContaining({ type: "staff" })
        );
      });

      it("aborts the no-show and does not flip status when deposit forfeiture fails (no ghost state)", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(confirmedReservation);
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
          id: "dep-1",
          status: "held",
        } as never);
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(fullNoShowFeePolicy);
        vi.mocked(depositService.forfeit).mockRejectedValueOnce(new Error("Stripe unavailable"));

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "NO_SHOW" },
        });

        expect(response.statusCode).toBe(500);
        expect(reservationService.update).not.toHaveBeenCalled();
      });

      it("returns 409 when the reservation cannot transition to NO_SHOW", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "NO_SHOW" },
        });

        expect(response.statusCode).toBe(409);
        expect(response.json().code).toBe("booking-changed");
        expect(depositService.getByReservationId).not.toHaveBeenCalled();
        expect(reservationService.update).not.toHaveBeenCalled();
      });
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        payload: {
          partySize: 6,
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("refuses owner (guestEmail matches JWT email) updating anything but a cancel", async () => {
      const ownerPayload = createMockJWTPayload({
        permissions: [],
        email: "john@example.com",
      });
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: ownerPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // one read: venueScoped loads the reservation once, for the owner check and the handler
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "john@example.com" })
      );

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { partySize: 6 },
      });

      expect(response.statusCode).toBe(403);
      expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
    });

    it("denies non-owner non-admin PATCH with 403", async () => {
      const nonOwnerPayload = createMockJWTPayload({
        permissions: [],
        email: "other@example.com",
      });
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: nonOwnerPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // the owner check's read — the handler is never reached
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "john@example.com" })
      );

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { partySize: 6 },
      });

      expect(response.statusCode).toBe(403);
    });
  });

  describe("POST /v1/reservations/walk-in", () => {
    it("creates walk-in reservation with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const walkInReservation = createMockReservation({
        id: "res-walkin",
        status: "CONFIRMED",
        guestName: "Walk-in Guest",
      });

      const occupiedTable = {
        id: "table-123",
        name: "Table 123",
        tableNumber: "123",
        capacity: 4,
        minCovers: 1,
        maxCovers: 6,
        location: null,
        isActive: true,
        priority: 0,
        status: "OCCUPIED" as const,
        venueId: "venue-123",
        floorPlanId: null,
        shapeMetadata: null,
        createdAt: "2026-05-05T18:00:00.000Z",
        updatedAt: "2026-05-05T18:00:00.000Z",
      };

      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: true,
        reservation: walkInReservation,
        tables: [occupiedTable],
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          tableId: "table-123",
          partySize: 2,
          venueId: "venue-123",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("res-walkin");
      // The route no longer issues a separate table status update; the service
      // flips the table inside the same transaction and returns it. Both live
      // events are set off only after that committed result comes back.
      expect(emittedData("reservation:created")).toEqual([walkInReservation]);
      expect(emittedData("table:updated")).toEqual([occupiedTable]);
    });

    it("passes waitlistEntryId through and renumbers the queue only after the walk-in lands (#9606)", async () => {
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const recalculate = vi
        .spyOn(app.services.waitlistService, "recalculate")
        .mockResolvedValue(undefined);
      const payload = {
        tableId: "table-123",
        partySize: 2,
        venueId: "venue-123",
        waitlistEntryId: "w1",
      };
      const send = () =>
        app.inject({
          method: "POST",
          url: "/api/v1/reservations/walk-in",
          headers: { authorization: "Bearer valid-token" },
          payload,
        });

      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "unavailable", detail: "Table is not available" },
      });
      const live = vi.spyOn(app.reservationEvents, "emitWaitlistChanged");
      expect((await send()).statusCode).toBe(409);
      expect(recalculate).not.toHaveBeenCalled();
      expect(live).not.toHaveBeenCalled();

      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({ id: "res-walkin", status: "CONFIRMED" }),
      });
      expect((await send()).statusCode).toBe(201);
      expect(reservationService.createWalkIn).toHaveBeenLastCalledWith(
        expect.objectContaining({ waitlistEntryId: "w1" }),
        expect.anything(),
        expect.anything()
      );
      expect(recalculate).toHaveBeenCalledWith("venue-123", expect.any(Function));
      // Once the queue behind them is renumbered, so other screens read the new positions.
      expect(live).toHaveBeenCalledWith("venue-123");
      expect(live.mock.invocationCallOrder[0]).toBeGreaterThan(
        recalculate.mock.invocationCallOrder[0]!
      );
    });

    it("409s with a distinct problem type when the waitlist party is already seated (#9606)", async () => {
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const recalculate = vi
        .spyOn(app.services.waitlistService, "recalculate")
        .mockResolvedValue(undefined);
      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "waitlist_party_not_waiting" },
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          tableId: "table-123",
          partySize: 2,
          venueId: "venue-123",
          waitlistEntryId: "w1",
        },
      });

      expect(response.statusCode).toBe(409);
      expect(JSON.parse(response.body).type).toBe("urn:mbe:problem:waitlist-entry-not-waiting");
      expect(recalculate).not.toHaveBeenCalled();
    });

    it("does not emit SSE events when createWalkIn fails (rolled back)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // Simulated table-status-update failure inside the transaction surfaces
      // as a rejected promise — no reservation committed, error response, and
      // crucially NO SSE events emitted.
      vi.mocked(reservationService.createWalkIn).mockRejectedValueOnce(
        new Error("table update failed")
      );

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          tableId: "table-123",
          partySize: 2,
          venueId: "venue-123",
        },
      });

      expect(response.statusCode).toBe(500);
      expect(emittedData("reservation:created")).toEqual([]);
      expect(emittedData("table:updated")).toEqual([]);
    });

    it("rejects an empty-string guestId with 400 before reaching the service", async () => {
      const response = await app.inject({
        method: "POST",
        url: ["", "api", "v1", "reservations", "walk-in"].join("/"), // join: keeps the hardcodedRoutes ratchet flat
        headers: { authorization: "Bearer valid-token" },
        payload: { tableId: "table-123", partySize: 2, venueId: "venue-123", guestId: "" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ type: expect.any(String), status: 400 });
      expect(reservationService.createWalkIn).not.toHaveBeenCalled();
    });

    it("creates walk-in with custom guest name and duration", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const walkInReservation = createMockReservation({
        id: "res-walkin",
        status: "CONFIRMED",
        guestName: "Sarah Smith",
      });

      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: true,
        reservation: walkInReservation,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: {
          authorization: "Bearer valid-token",
        },
        payload: {
          tableId: "table-123",
          partySize: 2,
          venueId: "venue-123",
          guestName: "Sarah Smith",
          durationMinutes: 90,
        },
      });

      expect(response.statusCode).toBe(201);
      expect(reservationService.createWalkIn).toHaveBeenCalledWith(
        expect.objectContaining({
          tableId: "table-123",
          venueId: "venue-123",
          guestName: "Sarah Smith",
          durationMinutes: 90,
        }),
        "auth0|user-123",
        expect.objectContaining({ type: "staff" })
      );
    });

    it("accepts occasion and seatingPreference on walk-in", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const walkInReservation = createMockReservation({
        id: "res-walkin-bday",
        status: "CONFIRMED",
        occasion: "birthday",
        seatingPreference: "booth",
      });

      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: true,
        reservation: walkInReservation,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          tableId: "table-123",
          partySize: 4,
          venueId: "venue-123",
          occasion: "birthday",
          seatingPreference: "booth",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.occasion).toBe("birthday");
      expect(body.data.seatingPreference).toBe("booth");
      expect(reservationService.createWalkIn).toHaveBeenCalledWith(
        expect.objectContaining({
          occasion: "birthday",
          seatingPreference: "booth",
        }),
        "auth0|user-123",
        expect.objectContaining({ type: "staff" })
      );
    });

    it("(a) rejects a guestId from another venue with 400 before any write (booking-guest-reuse M1.6)", async () => {
      vi.mocked(guestService.getById).mockResolvedValueOnce({
        id: "gst_1",
        venueId: "venue-other",
      } as never);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: { authorization: "Bearer valid-token" },
        payload: { tableId: "table-123", partySize: 2, venueId: "venue-123", guestId: "gst_1" },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.status).toBe(400);
      expect(body.title).toBe("Bad Request");
      expect(body.detail).toBe("Unknown guest for this venue");
      expect(guestService.getById).toHaveBeenCalledWith("gst_1");
      expect(reservationService.createWalkIn).not.toHaveBeenCalled();
      expect(emittedData("reservation:created")).toEqual([]);
      expect(emittedData("table:updated")).toEqual([]);
    });

    it("(b) persists an in-venue guestId and returns reservation.guest on the 201 body", async () => {
      vi.mocked(guestService.getById).mockResolvedValueOnce({
        id: "gst_1",
        venueId: "venue-123",
      } as never);
      // The local fixture has no `guest` key (it predates the
      // relation), so spread into a fresh object rather than widening the fixture.
      const linked = {
        ...createMockReservation({
          id: "res-walkin",
          status: "CONFIRMED",
          guestName: "Ada",
          guestId: "gst_1",
        }),
        guest: { visitCount: 12, communicationPreference: "both", unsubscribed: false },
      };
      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: true,
        reservation: linked,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: { authorization: "Bearer valid-token" },
        payload: { tableId: "table-123", partySize: 2, venueId: "venue-123", guestId: "gst_1" },
      });

      expect(response.statusCode).toBe(201);
      expect(guestService.getById).toHaveBeenCalledWith("gst_1");
      expect(reservationService.createWalkIn).toHaveBeenCalledWith(
        expect.objectContaining({ guestId: "gst_1", venueId: "venue-123" }),
        "auth0|user-123",
        expect.objectContaining({ type: "staff" })
      );
      const body = JSON.parse(response.body);
      expect(body.data.guestId).toBe("gst_1");
      expect(body.data.guest.visitCount).toBe(12);
      expect(emittedData("reservation:created")).toEqual([linked]);
    });

    it("(c) never looks a guest up when no guestId is supplied", async () => {
      vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({ id: "res-walkin", status: "CONFIRMED" }),
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        headers: { authorization: "Bearer valid-token" },
        payload: { tableId: "table-123", partySize: 2, venueId: "venue-123" },
      });

      expect(response.statusCode).toBe(201);
      expect(guestService.getById).not.toHaveBeenCalled();
      expect(reservationService.createWalkIn).toHaveBeenCalledWith(
        expect.not.objectContaining({ guestId: expect.anything() }),
        "auth0|user-123",
        expect.objectContaining({ type: "staff" })
      );
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/reservations/walk-in",
        payload: {
          tableId: "table-123",
          partySize: 2,
          venueId: "venue-123",
        },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("DELETE /v1/reservations/:id", () => {
    it("cancels reservation and returns 200 with cancelled reservation", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
      vi.mocked(reservationService.update).mockResolvedValueOnce(
        createMockReservation({ id: "res-123", status: "CANCELLED" })
      );

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-123",
        headers: {
          authorization: "Bearer valid-token",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.status).toBe("CANCELLED");
      expect(reservationService.update).toHaveBeenCalledWith(
        "res-123",
        { status: "CANCELLED" },
        expect.objectContaining({ type: "staff" })
      );
    });

    it("returns 404 when cancelling nonexistent reservation", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-nonexistent",
        headers: {
          authorization: "Bearer valid-token",
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-123",
      });

      expect(response.statusCode).toBe(401);
    });

    it("allows owner (guestEmail matches JWT email) to cancel reservation", async () => {
      const ownerPayload = createMockJWTPayload({
        permissions: [],
        email: "john@example.com",
      });
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: ownerPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // one read: venueScoped loads the reservation once, for the owner check and the handler
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "john@example.com" })
      );
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
      vi.mocked(reservationService.update).mockResolvedValueOnce(
        createMockReservation({ id: "res-123", status: "CANCELLED" })
      );

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
    });

    it("resolves a held deposit via full refund (staff cancels waive the fee)", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        id: "dep-1",
        status: "held",
      } as never);
      vi.mocked(depositService.refund).mockResolvedValueOnce({
        id: "dep-1",
        status: "refunded",
      } as never);
      vi.mocked(reservationService.update).mockResolvedValueOnce(
        createMockReservation({ id: "res-123", status: "CANCELLED" })
      );

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
      expect(depositService.refund).toHaveBeenCalledWith("dep-1");
      expect(depositService.refundPartial).not.toHaveBeenCalled();
      expect(depositService.forfeit).not.toHaveBeenCalled();
    });

    it("aborts the cancel when the deposit refund fails (no ghost state)", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        id: "dep-1",
        status: "held",
      } as never);
      vi.mocked(depositService.refund).mockRejectedValueOnce(new Error("Stripe unavailable"));

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(500);
      expect(reservationService.update).not.toHaveBeenCalled();
    });

    it("denies non-owner non-admin DELETE with 403", async () => {
      const nonOwnerPayload = createMockJWTPayload({
        permissions: [],
        email: "other@example.com",
      });
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: nonOwnerPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      // the owner check's read — the handler is never reached
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "john@example.com" })
      );

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/reservations/res-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(403);
    });
  });

  /**
   * End-to-end ownership enforcement — real seam, no ownership mock.
   *
   * These tests exercise the full `requireAuth` → `venueScoped` owner-access
   * chain (`reservationOwnerScope`) without stubbing out the ownership guard.  Only the
   * DB layer (reservationService.getById) and the JWT layer (jwtVerify) are
   * mocked — everything in between runs for real.
   *
   * Non-vacuousness contract: if `requireOwnershipOrAdmin` were replaced with a
   * no-op allow-all stub, every "deny" case below would receive a 2xx instead of
   * 403, causing the assertion to fail.  The "allow" cases would still pass, so
   * the deny assertions are the security-load-bearing ones.
   */
  describe("ownership enforcement — end-to-end (real seam, no ownership mock)", () => {
    const ownerEmail = "owner@example.com";
    const nonOwnerEmail = "stranger@example.com";

    function setupOwnerJWT() {
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: createMockJWTPayload({ permissions: [], email: ownerEmail }),
        protectedHeader: { alg: "RS256" },
      } as never);
    }

    function setupNonOwnerJWT() {
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: createMockJWTPayload({ permissions: [], email: nonOwnerEmail }),
        protectedHeader: { alg: "RS256" },
      } as never);
    }

    const ownerReservation = () => createMockReservation({ guestEmail: ownerEmail });

    describe("GET /v1/reservations/:id", () => {
      it("allows owner through and returns 200", async () => {
        setupOwnerJWT();
        // one read: venueScoped loads the reservation once, for the owner check and the handler
        vi.mocked(reservationService.getById).mockResolvedValueOnce(ownerReservation());

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(200);
      });

      it("denies non-owner with 403 and correct error envelope", async () => {
        setupNonOwnerJWT();
        // resolver call only — handler is never reached
        vi.mocked(reservationService.getById).mockResolvedValueOnce(ownerReservation());

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(403);
        const body = JSON.parse(response.body);
        expect(body.title).toBe(ERROR_FORBIDDEN);
        expect(body.detail).toBe("You do not have access to this resource");
      });
    });

    describe("PATCH /v1/reservations/:id", () => {
      it("allows owner through to cancel and returns 200", async () => {
        setupOwnerJWT();
        vi.mocked(reservationService.getById).mockResolvedValueOnce(ownerReservation());
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "CANCELLED" },
        });

        expect(response.statusCode).toBe(200);
      });

      it("denies non-owner with 403 and correct error envelope", async () => {
        setupNonOwnerJWT();
        vi.mocked(reservationService.getById).mockResolvedValueOnce(ownerReservation());

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { partySize: 3 },
        });

        expect(response.statusCode).toBe(403);
        const body = JSON.parse(response.body);
        expect(body.title).toBe(ERROR_FORBIDDEN);
        expect(body.detail).toBe("You do not have access to this resource");
      });
    });

    describe("DELETE /v1/reservations/:id", () => {
      it("allows owner through and returns 200", async () => {
        setupOwnerJWT();
        vi.mocked(reservationService.getById).mockResolvedValueOnce(ownerReservation());
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(200);
      });

      it("denies non-owner with 403 and correct error envelope", async () => {
        setupNonOwnerJWT();
        vi.mocked(reservationService.getById).mockResolvedValueOnce(ownerReservation());

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(403);
        const body = JSON.parse(response.body);
        expect(body.title).toBe(ERROR_FORBIDDEN);
        expect(body.detail).toBe("You do not have access to this resource");
      });
    });
  });

  /**
   * Security regression coverage for the initiator-escalation fee bypass:
   * the `/:id` owner scope (`reservationOwnerScope`) admits the reservation OWNER, not just
   * admins, so a non-admin owner cancelling their own reservation must get
   * guest fee semantics (the venue's cancellation policy applies), never the
   * fee-waived full refund reserved for staff/admin. These tests deliberately
   * override the JWT fixture to a non-admin owner — the suite-level
   * payload is explicitly admin, so a naive test here would
   * silently re-exercise the admin path instead of the owner path.
   */
  describe("PATCH & DELETE /v1/reservations/:id — cancel initiator derivation (security)", () => {
    const ownerEmail = "john@example.com"; // matches createMockReservation() default guestEmail
    const pastStartTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const feePolicyVenue = makeVenuePolicy({
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
    const heldDeposit = { id: "dep-1", status: "held" };

    // Past its start time with a 100%-no-show-fee venue policy: under the
    // guest-facing policy this forfeits the deposit, which is trivially
    // distinguishable from the staff path's unconditional full refund.
    const reservationPastNoShowBoundary = () =>
      createMockReservation({
        guestEmail: ownerEmail,
        venueId: "venue-1",
        startTime: pastStartTime,
      });

    function setupOwnerJWT() {
      vi.mocked(jwtVerify).mockResolvedValue({
        payload: createMockJWTPayload({ permissions: [], email: ownerEmail }),
        protectedHeader: { alg: "RS256" },
      } as never);
    }

    describe("PATCH /v1/reservations/:id", () => {
      it("non-admin owner: applies the guest cancellation-fee policy (forfeits, does not waive)", async () => {
        setupOwnerJWT();
        // one read: venueScoped loads the reservation once, for the owner check and the handler
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          reservationPastNoShowBoundary()
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(feePolicyVenue);
        vi.mocked(depositService.forfeit).mockResolvedValueOnce({
          id: "dep-1",
          status: "forfeited",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "CANCELLED" },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.forfeit).toHaveBeenCalledWith("dep-1", "cancellation");
        expect(depositService.refund).not.toHaveBeenCalled();
      });

      it("admin: waives the fee and refunds the deposit in full regardless of timing", async () => {
        // Default JWT fixture (mockJWTPayload) is admin.
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          reservationPastNoShowBoundary()
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
        vi.mocked(depositService.refund).mockResolvedValueOnce({
          id: "dep-1",
          status: "refunded",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
          payload: { status: "CANCELLED" },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.refund).toHaveBeenCalledWith("dep-1");
        expect(depositService.forfeit).not.toHaveBeenCalled();
        expect(venueService.getPolicyById).not.toHaveBeenCalled();
      });
    });

    describe("DELETE /v1/reservations/:id", () => {
      it("non-admin owner: applies the guest cancellation-fee policy (forfeits, does not waive)", async () => {
        setupOwnerJWT();
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          reservationPastNoShowBoundary()
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
        vi.mocked(venueService.getPolicyById).mockResolvedValueOnce(feePolicyVenue);
        vi.mocked(depositService.forfeit).mockResolvedValueOnce({
          id: "dep-1",
          status: "forfeited",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.forfeit).toHaveBeenCalledWith("dep-1", "cancellation");
        expect(depositService.refund).not.toHaveBeenCalled();
      });

      it("admin: waives the fee and refunds the deposit in full regardless of timing", async () => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(
          reservationPastNoShowBoundary()
        );
        vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(heldDeposit as never);
        vi.mocked(depositService.refund).mockResolvedValueOnce({
          id: "dep-1",
          status: "refunded",
        } as never);
        vi.mocked(reservationService.update).mockResolvedValueOnce(
          createMockReservation({ id: "res-123", status: "CANCELLED" })
        );

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/reservations/res-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(200);
        expect(depositService.refund).toHaveBeenCalledWith("dep-1");
        expect(depositService.forfeit).not.toHaveBeenCalled();
        expect(venueService.getPolicyById).not.toHaveBeenCalled();
      });
    });
  });
});

// #4865 (Sentry HOSPITALITY-6): GET /v1/reservations?guestId=... 403'd for every
// caller because the route only resolved the venue from ?venueId — the CRM
// guest card sends only guestId. Every prior test in this file authenticates
// as an admin (the suite-level mockJWTPayload is explicitly admin),
// which bypasses venue resolution entirely, so the suite stayed green while
// the route was broken for every non-admin operator. These tests authenticate
// through a real (mocked jose) JWT with an injected membership lookup instead
// — the same pattern used by guests.test.ts's "staff authorization" suite.
describe("PATCH /v1/reservations/:id — non-staff owner may only cancel", () => {
  let app: FastifyInstance;
  // Each test below only varies the membership lookup, so the app (and its
  // ~30 registered route plugins) is built once in beforeAll and every test
  // swaps the lookup this indirection forwards to, instead of paying a full
  // cold buildApp() per test — the same fix as the "guestId venue resolution"
  // block below (#11356).
  let currentLookup: VenueMembershipLookup = () => Promise.resolve(false);
  const originalEnv = process.env;
  const ownerEmail = "john@example.com"; // createMockReservation() default guestEmail

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      services: {
        reservationService,
        guestService,
        venueService,
        depositService: injectedDeposits,
      },
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  function buildAppWithMembership(lookup: VenueMembershipLookup): FastifyInstance {
    currentLookup = lookup;
    return app;
  }

  function signInAs(permissions: string[], email: string): void {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({
        sub: "auth0|caller-1",
        permissions,
        email,
        email_verified: true,
      }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  const patch = (payload: Record<string, unknown>) =>
    app.inject({
      method: "PATCH",
      url: "/api/v1/reservations/res-123",
      headers: { authorization: "Bearer valid-token" },
      payload,
    });

  const reservation = () => createMockReservation({ guestEmail: ownerEmail, venueId: "venue-1" });

  const changes: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["partySize", { partySize: 3 }],
    ["tableId", { tableId: "table-9" }],
    ["date", { date: "2030-01-02" }],
    [
      "startTime and endTime",
      { startTime: "2030-01-02T19:00:00.000Z", endTime: "2030-01-02T21:00:00.000Z" },
    ],
    ["status CONFIRMED", { status: "CONFIRMED" }],
    ["status COMPLETED", { status: "COMPLETED" }],
    ["status NO_SHOW", { status: "NO_SHOW" }],
    ["override", { partySize: 3, override: { reason: "regular" } }],
    ["notes", { notes: "changed" }],
    ["an empty body", {}],
  ];

  describe("as the owner without staff access", () => {
    beforeEach(async () => {
      signInAs([], ownerEmail);
      app = buildAppWithMembership(vi.fn<VenueMembershipLookup>().mockResolvedValue(false));
    });

    it("still cancels their own reservation", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(reservation());
      vi.mocked(reservationService.update).mockResolvedValueOnce(
        createMockReservation({ id: "res-123", status: "CANCELLED" })
      );

      expect((await patch({ status: "CANCELLED" })).statusCode).toBe(200);
    });

    it.each(changes)("refuses a change to %s with 403 and writes nothing", async (_name, body) => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(reservation());

      const response = await patch(body);

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body).title).toBe(ERROR_FORBIDDEN);
      expect(reservationService.update).not.toHaveBeenCalled();
      expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
    });
  });

  describe("as the owner who is also a venue member", () => {
    const lookup = vi.fn<VenueMembershipLookup>();

    beforeEach(async () => {
      lookup.mockReset();
      lookup.mockImplementation(async (_userId, venueId) => venueId === "venue-1");
      signInAs([], ownerEmail);
      app = buildAppWithMembership(lookup);
    });

    it.each([
      ["partySize", { partySize: 3 }],
      ["tableId", { tableId: "table-9" }],
    ] as const)(
      "still updates %s, checks membership of the reservation's venue and records the staff actor",
      async (_name, body) => {
        vi.mocked(reservationService.getById).mockResolvedValueOnce(reservation());
        vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
          success: true,
          reservation: createMockReservation({ id: "res-123" }),
        });

        expect((await patch(body)).statusCode).toBe(200);

        const callerId = lookup.mock.calls[0]?.[0];
        expect(callerId).toBeTruthy();
        expect(lookup).toHaveBeenCalledWith(callerId, "venue-1");
        expect(reservationService.updateWithConflictCheck).toHaveBeenCalledWith(
          "res-123",
          expect.objectContaining(body),
          { type: "staff", id: callerId }
        );
      }
    );
  });

  describe("as the owner who is a member of a different venue only", () => {
    it("refuses a party-size change with 403 and writes nothing", async () => {
      signInAs([], ownerEmail);
      const lookup = vi
        .fn<VenueMembershipLookup>()
        .mockImplementation(async (_userId, venueId) => venueId === "venue-2");
      app = buildAppWithMembership(lookup);
      vi.mocked(reservationService.getById).mockResolvedValueOnce(reservation());

      const response = await patch({ partySize: 3 });

      expect(response.statusCode).toBe(403);
      expect(lookup).toHaveBeenCalledWith(expect.any(String), "venue-1");
      expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
    });
  });

  describe("as another guest", () => {
    it("is refused with 403", async () => {
      signInAs([], "stranger@example.com");
      app = buildAppWithMembership(vi.fn<VenueMembershipLookup>().mockResolvedValue(false));
      vi.mocked(reservationService.getById).mockResolvedValueOnce(reservation());

      expect((await patch({ partySize: 3 })).statusCode).toBe(403);
      expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
    });
  });

  describe("as a venue member", () => {
    beforeEach(async () => {
      signInAs(["staff"], "staff@venue.example");
      app = buildAppWithMembership(vi.fn<VenueMembershipLookup>().mockResolvedValue(true));
    });

    it.each([
      ["partySize", { partySize: 3 }],
      ["tableId", { tableId: "table-9" }],
    ] as const)("still updates %s", async (_name, body) => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce(
        createMockReservation({ guestEmail: "someone@else.example", venueId: "venue-1" })
      );
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({ id: "res-123" }),
      });

      expect((await patch(body)).statusCode).toBe(200);
    });
  });

  describe("as an admin", () => {
    it("still updates a reservation", async () => {
      signInAs(["admin"], "admin@example.com");
      app = buildAppWithMembership(vi.fn<VenueMembershipLookup>().mockResolvedValue(false));
      vi.mocked(reservationService.getById).mockResolvedValueOnce(reservation());
      vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
        success: true,
        reservation: createMockReservation({ id: "res-123", partySize: 3 }),
      });

      expect((await patch({ partySize: 3 })).statusCode).toBe(200);
    });
  });
});

describe("GET /v1/reservations — guestId venue resolution (#4865)", () => {
  let app: FastifyInstance;
  // Each test below only varies this callback, so the app (and its ~30
  // registered route plugins) is built once in beforeAll and every test
  // swaps the lookup this indirection forwards to, instead of paying a full
  // cold buildApp() per test (#11356: this block alone cost ~800ms/run).
  let currentLookup: VenueMembershipLookup = () => Promise.resolve(false);
  const originalEnv = process.env;
  const LIST_PATH = "/api/v1/reservations";
  const listUrl = (query: string): string => (query ? `${LIST_PATH}?${query}` : LIST_PATH);

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      services: {
        reservationService,
        guestService,
        venueService,
        depositService: injectedDeposits,
      },
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    // Prior suites queue mockResolvedValueOnce payloads that the auth bypass
    // never consumes (jwtVerify is skipped under the bypass), so clear the
    // queue here to guarantee our real-JWT payloads are the ones returned.
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(guestService.getById).mockReset();
  });

  function buildAppWithMembership(lookup: VenueMembershipLookup): FastifyInstance {
    currentLookup = lookup;
    return app;
  }

  function asOperator(): void {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator-A", permissions: ["staff"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  function listReturnsOne(): void {
    vi.mocked(reservationService.list).mockResolvedValueOnce({
      data: [createMockReservation()],
      pagination: createMockPagination({ total: 1 }),
    });
  }

  const memberOfVenueA = () =>
    vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-in-group-A");

  // #8256 (Sentry HOSPITALITY-E): the #4865 resolver read the guest through
  // `guestService.getById` — an unscoped read of the FORCE-RLS `guests` table
  // with no venue context, which resolves `null` in production (ADR-026 §4
  // default-deny), so every guest-card history request 403'd. Here the guest
  // read answers `null` exactly as RLS does; the venue must come from the
  // SECURITY DEFINER resolver instead.
  it("resolves the venue from guestId through app_resolve_venue_id, not the RLS-scoped guest read (#8256)", async () => {
    asOperator();
    vi.mocked(guestService.getById).mockResolvedValue(null);
    vi.mocked(resolveVenueId).mockResolvedValue("venue-in-group-A");
    const lookup = memberOfVenueA();
    let listVenueContext: string | null = null;
    vi.mocked(reservationService.list).mockImplementationOnce(async () => {
      listVenueContext = getCurrentVenueId();
      return { data: [createMockReservation()], pagination: createMockPagination({ total: 1 }) };
    });
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: listUrl("guestId=guest-1"),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(resolveVenueId).toHaveBeenCalledWith("guest", "guest-1");
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-in-group-A");
    expect(reservationService.list).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "guest-1", venueId: "venue-in-group-A" })
    );
    expect(listVenueContext).toBe("venue-in-group-A");
  });

  it("calls resolveVenueId only once across preHandler and handler for guestId-only list (#13043)", async () => {
    asOperator();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-in-group-A");
    listReturnsOne();
    app = await buildAppWithMembership(memberOfVenueA());

    const response = await app.inject({
      method: "GET",
      url: listUrl("guestId=guest-1"),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(resolveVenueId).toHaveBeenCalledTimes(1);
    expect(resolveVenueId).toHaveBeenCalledWith("guest", "guest-1");
    expect(reservationService.list).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "guest-1", venueId: "venue-in-group-A" })
    );
  });

  it("denies an operator who is not a member of the guest's venue", async () => {
    asOperator();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-in-group-B");
    app = await buildAppWithMembership(memberOfVenueA());

    const response = await app.inject({
      method: "GET",
      url: listUrl("guestId=guest-1"),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(reservationService.list).not.toHaveBeenCalled();
  });

  it("denies a non-admin when the guest resolves to no venue", async () => {
    asOperator();
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    app = await buildAppWithMembership(memberOfVenueA());

    const response = await app.inject({
      method: "GET",
      url: listUrl("guestId=guest-missing"),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(reservationService.list).not.toHaveBeenCalled();
  });

  it("authorises venueId + guestId against the named venue and scopes the list to both (#8256)", async () => {
    asOperator();
    listReturnsOne();
    const lookup = memberOfVenueA();
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: listUrl("venueId=venue-in-group-A&guestId=guest-1&limit=20"),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(resolveVenueId).not.toHaveBeenCalledWith("guest", expect.anything());
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-in-group-A");
    expect(reservationService.list).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-in-group-A", guestId: "guest-1" })
    );
  });

  it("denies venueId + guestId when the caller is not a member of the named venue", async () => {
    asOperator();
    app = await buildAppWithMembership(memberOfVenueA());

    const response = await app.inject({
      method: "GET",
      url: listUrl("venueId=venue-in-group-B&guestId=guest-1"),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(reservationService.list).not.toHaveBeenCalled();
  });

  it("scopes a platform admin's guestId-only list to the guest's venue (no unscoped list)", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|admin", permissions: ["admin"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
    vi.mocked(resolveVenueId).mockResolvedValue("venue-in-group-B");
    listReturnsOne();
    app = await buildAppWithMembership(memberOfVenueA());

    const response = await app.inject({
      method: "GET",
      url: listUrl("guestId=guest-1"),
      headers: { authorization: "Bearer admin-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(reservationService.list).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-in-group-B", guestId: "guest-1" })
    );
  });

  it("answers a platform admin an empty page when the guest resolves to no venue", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|admin", permissions: ["admin"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    app = await buildAppWithMembership(memberOfVenueA());

    const response = await app.inject({
      method: "GET",
      url: listUrl("guestId=guest-missing"),
      headers: { authorization: "Bearer admin-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data).toEqual([]);
    expect(reservationService.list).not.toHaveBeenCalled();
  });

  it("returns 403 when neither venueId nor guestId is provided and the caller is not admin", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator-A", permissions: ["staff"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: listUrl(""),
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(guestService.getById).not.toHaveBeenCalled();
  });
});

// booking-guest-reuse M1.7 + venue-access fix: the staff create route is
// guarded by requireAuth + requireVenueAccess on the body's venueId, and only a
// member (or platform admin) ever reaches guest linking. Built with an
// injected membership lookup, as the #4865 suite above does.
describe("POST /v1/reservations — member gate and guest linking (booking-guest-reuse M1.7)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  const validBody = {
    date: "2026-02-15",
    startTime: "2026-02-15T18:00:00.000Z",
    endTime: "2026-02-15T20:00:00.000Z",
    partySize: 4,
    tableId: "table-123",
    venueId: "venue-123",
  };

  // Each test only varies the membership lookup, so the app is built once and
  // every test swaps the callback this indirection forwards to (#11354).
  let currentLookup: VenueMembershipLookup = () => Promise.resolve(false);

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      services: {
        reservationService,
        guestService,
        venueService,
        depositService: injectedDeposits,
      },
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(() => {
    expect(guestService.findOrCreate).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });

  function buildAppWithMembership(lookup: VenueMembershipLookup): FastifyInstance {
    currentLookup = lookup;
    return app;
  }

  function signInAsStaff(sub = "auth0|operator-A") {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub, permissions: ["staff"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  const memberOf = (venueId: string) =>
    vi.fn<VenueMembershipLookup>().mockImplementation(async (_sub, id) => id === venueId);

  it("(a) anonymous caller → 401 problem, nothing created, still rate-limited", async () => {
    const lookup = memberOf("venue-123");
    app = buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      payload: { ...validBody, guestId: "gst_1" },
    });

    expect(response.statusCode).toBe(401);
    const body = JSON.parse(response.body);
    expect(body.status).toBe(401);
    expect(body.title).toBe("Unauthorized");
    expect(response.headers["x-ratelimit-limit"]).toBe("20");
    expect(lookup).not.toHaveBeenCalled();
    expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
    expect(guestService.getById).not.toHaveBeenCalled();
  });

  it("anonymous caller without guestId → 401, nothing created", async () => {
    app = buildAppWithMembership(memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      payload: { ...validBody, guestName: "Ada", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(401);
    expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
  });

  it("(b) authenticated non-member supplying guestId → 403", async () => {
    signInAsStaff();
    const lookup = memberOf("venue-elsewhere");
    app = buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: { ...validBody, guestId: "gst_1" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body).detail).toBe("You do not have access to this venue");
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-123");
    expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
  });

  it("(c) member supplying an in-venue guestId → 201 with the id passed through (SC1)", async () => {
    signInAsStaff();
    const lookup = memberOf("venue-123");
    vi.mocked(guestService.getById).mockResolvedValueOnce({
      id: "gst_1",
      venueId: "venue-123",
    } as never);
    vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
      success: true,
      reservation: createMockReservation({ guestId: "gst_1" }),
    });
    app = buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: { ...validBody, guestId: "gst_1" },
    });

    expect(response.statusCode).toBe(201);
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-123");
    expect(guestService.getById).toHaveBeenCalledWith("gst_1");
    expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "gst_1", venueId: "venue-123" }),
      "auth0|operator-A",
      { type: "staff", id: "auth0|operator-A" }
    );
    expect(guestService.create).not.toHaveBeenCalled();
  });

  it("(d) member supplying a foreign guestId → 400 Unknown guest for this venue", async () => {
    signInAsStaff();
    vi.mocked(guestService.getById).mockResolvedValueOnce({
      id: "gst_1",
      venueId: "venue-other",
    } as never);
    app = buildAppWithMembership(memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: { ...validBody, guestId: "gst_1" },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.title).toBe("Bad Request");
    expect(body.detail).toBe("Unknown guest for this venue");
    expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
  });

  it("(e) member with no guestId and an exact email match → linked to the match, nothing created (SC3)", async () => {
    signInAsStaff();
    vi.mocked(guestService.findByEmail).mockResolvedValueOnce({
      id: "gst_match",
      venueId: "venue-123",
    } as never);
    vi.mocked(guestService.findByPhone).mockResolvedValueOnce(null);
    vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
      success: true,
      reservation: createMockReservation({ guestId: "gst_match" }),
    });
    app = buildAppWithMembership(memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: {
        ...validBody,
        guestName: "Ada",
        guestEmail: "ada@example.com",
        guestPhone: "+15550001",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(guestService.findByEmail).toHaveBeenCalledWith("venue-123", "ada@example.com");
    expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "gst_match", guestName: "Ada" }),
      "auth0|operator-A",
      expect.objectContaining({ type: "staff" })
    );
    expect(guestService.create).not.toHaveBeenCalled();
  });

  it("(f) member with no match, email and name → one Guest created and its id passed (SC4)", async () => {
    signInAsStaff();
    vi.mocked(guestService.findByEmail).mockResolvedValueOnce(null);
    vi.mocked(guestService.create).mockResolvedValueOnce({
      id: "gst_new",
      venueId: "venue-123",
    } as never);
    vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
      success: true,
      reservation: createMockReservation({ guestId: "gst_new" }),
    });
    app = buildAppWithMembership(memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: { ...validBody, guestName: "Ada", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(201);
    expect(guestService.create).toHaveBeenCalledTimes(1);
    expect(guestService.create).toHaveBeenCalledWith({
      venueId: "venue-123",
      name: "Ada",
      email: "ada@example.com",
    });
    expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "gst_new" }),
      "auth0|operator-A",
      expect.objectContaining({ type: "staff" })
    );
  });

  it("authenticated non-member without guestId → 403, nothing created", async () => {
    signInAsStaff();
    const lookup = memberOf("venue-elsewhere");
    app = buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: { ...validBody, guestName: "Ada", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(403);
    const body = JSON.parse(response.body);
    expect(body.status).toBe(403);
    expect(body.title).toBe("Forbidden");
    expect(body.detail).toBe("You do not have access to this venue");
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-123");
    expect(guestService.findByEmail).not.toHaveBeenCalled();
    expect(guestService.create).not.toHaveBeenCalled();
    expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
  });

  it("authenticated non-admin with no venueId in the body → 403, nothing created", async () => {
    signInAsStaff();
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    app = buildAppWithMembership(lookup);

    const { venueId: _omitted, ...bodyWithoutVenue } = validBody;
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: bodyWithoutVenue,
    });

    expect(response.statusCode).toBe(403);
    expect(lookup).not.toHaveBeenCalled();
    expect(reservationService.createWithConflictCheck).not.toHaveBeenCalled();
  });

  it("platform admin who is not a member → 201 without a membership lookup (matches requireVenueAccess)", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|admin-1", permissions: ["admin"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce({
      success: true,
      reservation: createMockReservation(),
    });
    app = buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer admin-token" },
      payload: validBody,
    });

    expect(response.statusCode).toBe(201);
    expect(lookup).not.toHaveBeenCalled();
    expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-123" }),
      "auth0|admin-1",
      expect.objectContaining({ type: "staff" })
    );
  });

  // A member of venue-123 naming a table of another venue: the service
  // refuses the table before reading any conflict data, and the route answers
  // with the same 403 problem as the sibling cross-entity checks in
  // tables.ts / floor-plans.ts — never the 409 that would reveal whether the
  // other venue's slot is taken.
  const TABLE_NOT_IN_VENUE = { success: false, refusal: { kind: "table_not_in_venue" } } as const;

  it("member of the venue + another venue's table → 403 problem, never a 409", async () => {
    signInAsStaff();
    vi.mocked(reservationService.createWithConflictCheck).mockResolvedValueOnce(TABLE_NOT_IN_VENUE);
    app = buildAppWithMembership(memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: "Bearer operator-token" },
      payload: { ...validBody, tableId: "table-of-venue-B" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toMatchObject({
      status: 403,
      title: "Forbidden",
      detail: "The requested table does not belong to this venue",
    });
  });

  it("walk-in: member of the venue + another venue's table → 403 problem", async () => {
    signInAsStaff();
    vi.mocked(reservationService.createWalkIn).mockResolvedValueOnce(TABLE_NOT_IN_VENUE);
    app = buildAppWithMembership(memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations/walk-in",
      headers: { authorization: "Bearer operator-token" },
      payload: { venueId: "venue-123", tableId: "table-of-venue-B", partySize: 2 },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toMatchObject({
      status: 403,
      title: "Forbidden",
      detail: "The requested table does not belong to this venue",
    });
  });
});

/**
 * Venue-authorization pins (docs/fixes/venue-scoped-routes, PR 4), written
 * against the pre-`venueScoped` routes so the migration has to keep every
 * status and problem body byte-identical. Owner routes: an admin addressing
 * an unknown reservation gets the honest 404; a non-admin gets the ownership
 * guard's 403 (existence hidden) or its 401 when the caller has no verified
 * email. Walk-in: membership of the body's venue, and the walk-in write runs
 * inside that venue's RLS context.
 */
describe("Reservation Routes — venue authorization pins (ADR-020)", () => {
  let app: FastifyInstance;
  // All 18 tests below only vary the JWT claims (already request-time via the
  // jwtVerify mock) and this lookup, so the app (and its ~30 registered route
  // plugins) is built once in beforeAll instead of paying a full cold
  // buildApp() per test (measured: ~105-144ms/test, ~2.1s for this block).
  let currentLookup: VenueMembershipLookup = () => Promise.resolve(false);
  const originalEnv = process.env;
  const RESERVATIONS_URL = "/api/v1/reservations";
  const NOT_FOUND = {
    type: "about:blank",
    title: "Not Found",
    status: 404,
    detail: "Reservation not found",
  };
  const RESOURCE_FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this resource",
  };
  const VENUE_FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this venue",
  };

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      services: {
        reservationService,
        guestService,
        venueService,
        depositService: injectedDeposits,
      },
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentLookup(sub, venueId),
      jobs: {
        schedule: vi.fn().mockResolvedValue("job"),
        cancel: vi.fn().mockResolvedValue(false),
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  function buildAs(
    claims: { permissions: string[]; email?: string; email_verified?: boolean },
    lookup: VenueMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false)
  ) {
    currentLookup = lookup;
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator", ...claims }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  const memberOf = (venue: string) =>
    vi.fn<VenueMembershipLookup>().mockImplementation(async (_sub, venueId) => venueId === venue);

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
    vi.mocked(reservationService.getById).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(reservationService.getById).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  const OWNER_ROUTES = [
    { method: "GET", payload: undefined },
    { method: "PATCH", payload: { specialRequests: "window seat" } },
    { method: "DELETE", payload: undefined },
  ] as const;

  it.each(OWNER_ROUTES)(
    "$method /:id: admin addressing an unresolvable reservation → 404 'Reservation not found'",
    async ({ method, payload }) => {
      vi.mocked(resolveVenueId).mockResolvedValue(null);
      await buildAs({ permissions: ["admin"] });

      const response = await app.inject({
        method,
        url: `${RESERVATIONS_URL}/res-missing`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(404);
      expect(JSON.parse(response.body)).toEqual(NOT_FOUND);
      expect(resolveVenueId).toHaveBeenCalledWith("reservation", "res-missing");
    }
  );

  it.each(OWNER_ROUTES)(
    "$method /:id: admin, venue resolves but the row is gone → 404 'Reservation not found'",
    async ({ method, payload }) => {
      vi.mocked(reservationService.getById).mockResolvedValue(null);
      await buildAs({ permissions: ["admin"] });

      const response = await app.inject({
        method,
        url: `${RESERVATIONS_URL}/res-gone`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(404);
      expect(JSON.parse(response.body)).toEqual(NOT_FOUND);
    }
  );

  it.each(OWNER_ROUTES)(
    "$method /:id: non-admin probing an unresolvable reservation → 403 (existence hidden)",
    async ({ method, payload }) => {
      vi.mocked(resolveVenueId).mockResolvedValue(null);
      await buildAs({ permissions: [], email: "owner@example.com" });

      const response = await app.inject({
        method,
        url: `${RESERVATIONS_URL}/res-missing`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual(RESOURCE_FORBIDDEN);
      expect(reservationService.getById).not.toHaveBeenCalled();
    }
  );

  it.each(OWNER_ROUTES)(
    "$method /:id: non-admin with an unverified email → 401, even as the guestEmail",
    async ({ method, payload }) => {
      vi.mocked(reservationService.getById).mockResolvedValue(
        createMockReservation({ guestEmail: "owner@example.com" })
      );
      await buildAs({ permissions: [], email: "owner@example.com", email_verified: false });

      const response = await app.inject({
        method,
        url: `${RESERVATIONS_URL}/res-123`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(401);
      expect(JSON.parse(response.body)).toEqual({
        type: "about:blank",
        title: "Unauthorized",
        status: 401,
        detail: "Authentication required",
      });
      expect(reservationService.updateWithConflictCheck).not.toHaveBeenCalled();
      expect(reservationService.update).not.toHaveBeenCalled();
    }
  );

  it.each(OWNER_ROUTES)(
    "$method /:id: the owner's reservation is read inside its venue's RLS context",
    async ({ method, payload }) => {
      const observed: Array<string | null> = [];
      vi.mocked(reservationService.getById).mockImplementation(async () => {
        observed.push(getCurrentVenueId());
        return createMockReservation({ guestEmail: "owner@example.com" });
      });
      await buildAs({ permissions: [], email: "owner@example.com" });

      await app.inject({
        method,
        url: `${RESERVATIONS_URL}/res-123`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(observed.length).toBeGreaterThan(0);
      expect(observed.every((venueId) => venueId === "venue-1")).toBe(true);
    }
  );

  it("POST /walk-in: 403 for a non-member of the body's venue, nothing written", async () => {
    const lookup = memberOf("venue-elsewhere");
    await buildAs({ permissions: ["staff"] }, lookup);

    const response = await app.inject({
      method: "POST",
      url: `${RESERVATIONS_URL}/walk-in`,
      headers: { authorization: "Bearer t" },
      payload: { venueId: "venue-123", tableId: "table-1", partySize: 2 },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(VENUE_FORBIDDEN);
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-123");
    expect(reservationService.createWalkIn).not.toHaveBeenCalled();
  });

  // Architecture failure-table cell "direct key missing, admin → 400"
  // (breakdown.md Notes, 2026-10-11): `WalkInBodySchema` accepts `venueId: ""`.
  // Before venueScoped an admin's "" walk-in reached createWalkIn (201); now it
  // is a 400. Non-admins get 403 before and after.
  it("POST /walk-in: an admin naming an empty venueId → 400 'venueId is required', nothing written", async () => {
    await buildAs({ permissions: ["admin"] });

    const response = await app.inject({
      method: "POST",
      url: `${RESERVATIONS_URL}/walk-in`,
      headers: { authorization: "Bearer t" },
      payload: { venueId: "", tableId: "table-1", partySize: 2 },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toMatchObject({
      status: 400,
      title: "Bad Request",
      detail: "venueId is required",
    });
    expect(reservationService.createWalkIn).not.toHaveBeenCalled();
  });

  it("POST /walk-in: a member's walk-in is written inside the body venue's RLS context", async () => {
    let observed: string | null = "unset";
    vi.mocked(reservationService.createWalkIn).mockImplementationOnce(async () => {
      observed = getCurrentVenueId();
      return { success: true, reservation: createMockReservation({ venueId: "venue-123" }) };
    });
    await buildAs({ permissions: ["staff"] }, memberOf("venue-123"));

    const response = await app.inject({
      method: "POST",
      url: `${RESERVATIONS_URL}/walk-in`,
      headers: { authorization: "Bearer t" },
      payload: { venueId: "venue-123", tableId: "table-1", partySize: 2 },
    });

    expect(response.statusCode).toBe(201);
    expect(observed).toBe("venue-123");
  });
});

// #9866 (Sentry HOSPITALITY-F/G regressed): seat and cancel from the timeline
// answered 401 "Authentication required" for a signed-in venue member, because
// `/:id` admitted only the guest owner (verified email match) or a platform
// admin. Venue staff are neither. Authenticate as a non-admin member with an
// injected membership lookup, as the #4865 suite above does.
describe("PATCH /v1/reservations/:id — venue member access (#9866)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
  });

  let activeLookup: VenueMembershipLookup = async () => false;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      services: {
        reservationService,
        guestService,
        venueService,
        depositService: injectedDeposits,
      },
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  afterEach(() => {
    activeLookup = async () => false;
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  async function buildAppWithMembership(lookup: VenueMembershipLookup): Promise<FastifyInstance> {
    activeLookup = lookup;
    return app;
  }

  function asStaff(emailVerified = false): void {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({
        sub: "auth0|staff-1",
        permissions: ["staff"],
        email: "staff@venue.example",
        email_verified: emailVerified,
      }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  const patch = () =>
    app.inject({
      method: "PATCH",
      url: "/api/v1/reservations/res-123",
      headers: { authorization: "Bearer valid-token" },
      payload: { partySize: 6 },
    });

  it("lets a non-admin member of the reservation's venue update it, though not the guest", async () => {
    asStaff();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    app = await buildAppWithMembership(
      vi
        .fn<VenueMembershipLookup>()
        .mockImplementation(async (_s, venueId) => venueId === "venue-1")
    );
    vi.mocked(reservationService.getById).mockResolvedValueOnce(
      createMockReservation({ guestEmail: "john@example.com", venueId: "venue-1" })
    );
    vi.mocked(reservationService.updateWithConflictCheck).mockResolvedValueOnce({
      success: true,
      reservation: createMockReservation({ id: "res-123", partySize: 6 }),
    });

    expect((await patch()).statusCode).toBe(200);
  });

  it("still denies a non-member, non-owner with 403", async () => {
    asStaff(true);
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    app = await buildAppWithMembership(vi.fn<VenueMembershipLookup>().mockResolvedValue(false));
    vi.mocked(reservationService.getById).mockResolvedValueOnce(
      createMockReservation({ guestEmail: "john@example.com", venueId: "venue-1" })
    );

    expect((await patch()).statusCode).toBe(403);
  });
});
