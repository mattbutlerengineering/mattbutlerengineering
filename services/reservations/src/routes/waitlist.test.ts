import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { DomainServices } from "../services/domain-services.js";
import type { ReservationEvent } from "../services/events.js";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { createMockJWTPayload } from "../test/mocks.js";
import { resolveGuestLink } from "../services/guest-link.js";
import { latestBookingLocale } from "../services/win-back-store.js";

// Mock the waitlist service
// Domain services are injected via buildApp({ services }) (issue #6772), so the
// migrated routes need no vi.mock of their service modules.
const waitlistService = {
  create: vi.fn(),
  listWaiting: vi.fn(),
  listActive: vi.fn(),
  getById: vi.fn(),
  withLiveEstimates: vi.fn(async (entries: unknown[]) => entries),
  seat: vi.fn(),
  cancel: vi.fn(),
  expire: vi.fn(),
  markNotified: vi.fn(),
} as unknown as DomainServices["waitlistService"];

// Mock the waitlist notifier
vi.mock("../services/waitlist-notifier.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createDefaultWaitlistNotifier: vi.fn(() => ({
      notifyAdded: vi.fn().mockResolvedValue(undefined),
      notifyPositionUpdate: vi.fn().mockResolvedValue(undefined),
      notifyTableReady: vi.fn().mockResolvedValue(true),
      handleExpiry: vi.fn().mockResolvedValue(undefined),
    })),
    validatePhone: vi.fn().mockReturnValue(true),
  };
});

// Mock the database
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// ADR-026 §3.3 item 2 / #5369 PR 5: former `venueIdFromEntity`/former `loadInVenueContext`
// (used by the waitlist routes' entity-addressed preHandlers and handler
// bodies) now resolve venue ids via `resolveVenueId`, a raw `$queryRaw` call
// this suite's plain `createMockDatabaseService()` stub can't answer. Route
// tests exercise application logic, not real RLS resolution (that's
// `rls-route-sweep.integration.test.ts`), so resolve to a constant non-null
// venue id here — each test's own service-layer mock (e.g.
// `waitlistService.getById`) still drives the specific-case behavior.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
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

vi.mock("../services/guest-link.js", () => ({
  resolveGuestLink: vi.fn().mockResolvedValue({ ok: true, guestId: null }),
}));
vi.mock("../services/win-back-store.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  latestBookingLocale: vi.fn(),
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

// Mock hold service
vi.mock("../services/hold.js", () => ({
  holdService: {
    create: vi.fn(),
    getById: vi.fn(),
    getBySessionId: vi.fn(),
    release: vi.fn(),
    cleanupExpired: vi.fn(),
    maybeCleanup: vi.fn(),
  },
}));

// Mock confirm-hold
vi.mock("../services/confirm-hold.js", () => ({
  confirmHold: vi.fn(),
}));

// Mock availability service
vi.mock("../services/availability.js", () => ({
  availabilityService: {
    generateTimeSlots: vi.fn(),
    getAvailableDates: vi.fn(),
    findBestTable: vi.fn(),
    estimateDuration: vi.fn(),
  },
}));

// Mock jose library
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { holdService } from "../services/hold.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { jwtVerify } from "jose";

const WAITLIST_URL = "/api/v1/waitlist";

const AUTH_HEADERS = { authorization: "Bearer valid-token", "x-auth-bypass": "true" };

const mockEntry = {
  id: "entry-1",
  venueId: "venue-1",
  partySize: 3,
  guestName: "Alice",
  guestPhone: "555-1234",
  position: 1,
  estimatedWaitMinutes: 30,
  status: "waiting",
  notifiedAt: null,
  expiresAt: null,
  createdAt: new Date("2026-05-25T10:00:00.000Z"),
  updatedAt: new Date("2026-05-25T10:00:00.000Z"),
};

const mockEntry2 = {
  id: "entry-2",
  venueId: "venue-1",
  partySize: 2,
  guestName: "Bob",
  guestPhone: "555-5678",
  position: 2,
  estimatedWaitMinutes: 60,
  status: "waiting",
  notifiedAt: null,
  expiresAt: null,
  createdAt: new Date("2026-05-25T10:05:00.000Z"),
  updatedAt: new Date("2026-05-25T10:05:00.000Z"),
};

describe("Waitlist Routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app per describe: the waitlist service is an injected mock cleared per
  // test, and the global rate-limit bucket is rotated per test (perTestClientIp).
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { waitlistService } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    vi.clearAllMocks();
    vi.mocked(holdService.maybeCleanup).mockResolvedValue(false);
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("live updates (#14358)", () => {
    const heard = async (act: () => Promise<{ statusCode: number }>) => {
      const venues: string[] = [];
      const listen = (event: ReservationEvent) => {
        if (event.type === "waitlist:changed") venues.push(event.venueId);
      };
      app.reservationEvents.on("change", listen);
      const { statusCode } = await act();
      app.reservationEvents.off("change", listen);
      return { statusCode, venues };
    };

    it("tells other screens when a party joins", async () => {
      vi.mocked(waitlistService.create).mockResolvedValue(mockEntry as never);
      const payload = {
        venueId: "venue-1",
        partySize: 3,
        guestName: "Alice",
        guestPhone: "555-1234",
      };
      const join = () =>
        app.inject({ method: "POST", url: WAITLIST_URL, headers: AUTH_HEADERS, payload });
      expect(await heard(join)).toEqual({ statusCode: 201, venues: ["venue-1"] });
    });

    it.each(["seat", "cancel", "expire"] as const)("tells them on %s", async (action) => {
      vi.mocked(waitlistService.getById).mockResolvedValue(mockEntry as never);
      vi.mocked(waitlistService[action]).mockResolvedValue(mockEntry as never);
      const act = () =>
        app.inject({
          method: "PUT",
          url: `${WAITLIST_URL}/entry-1/${action}`,
          headers: AUTH_HEADERS,
        });
      expect(await heard(act)).toEqual({ statusCode: 200, venues: ["venue-1"] });

      vi.mocked(waitlistService[action]).mockResolvedValue(null);
      expect(await heard(act)).toEqual({ statusCode: 404, venues: [] });
    });
  });

  describe("POST /api/v1/waitlist", () => {
    it("creates entry and returns 201", async () => {
      vi.mocked(waitlistService.create).mockResolvedValue(mockEntry as never);

      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          partySize: 3,
          guestName: "Alice",
          guestPhone: "555-1234",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("entry-1");
      expect(body.data.position).toBe(1);
      expect(body.data.venueId).toBe("venue-1");
      expect(waitlistService.create).toHaveBeenCalledWith({
        venueId: "venue-1",
        partySize: 3,
        guestName: "Alice",
        guestPhone: "555-1234",
      });
    });

    it("writes to a known guest in the language of their bookings (#14807)", async () => {
      vi.mocked(waitlistService.create).mockResolvedValue(mockEntry as never);
      vi.mocked(resolveGuestLink).mockResolvedValueOnce({ ok: true, guestId: "guest-1" });
      vi.mocked(latestBookingLocale).mockResolvedValueOnce("es-MX");
      const payload = {
        venueId: "venue-1",
        partySize: 3,
        guestName: "Alice",
        guestPhone: "555-1234",
      };

      await app.inject({ method: "POST", url: WAITLIST_URL, headers: AUTH_HEADERS, payload });

      expect(resolveGuestLink).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", guestPhone: "555-1234" })
      );
      expect(latestBookingLocale).toHaveBeenCalledWith("venue-1", "guest-1");
      expect(waitlistService.create).toHaveBeenLastCalledWith({ ...payload, locale: "es-MX" });
    });

    it("passes optional guestEmail to service and returns it on wire", async () => {
      vi.mocked(waitlistService.create).mockResolvedValue({
        ...mockEntry,
        guestEmail: "alice@example.com",
      } as never);

      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          partySize: 3,
          guestName: "Alice",
          guestPhone: "555-1234",
          guestEmail: "alice@example.com",
        },
      });

      expect(response.statusCode).toBe(201);
      expect(JSON.parse(response.body).data.guestEmail).toBe("alice@example.com");
      expect(waitlistService.create).toHaveBeenCalledWith(
        expect.objectContaining({ guestEmail: "alice@example.com" })
      );
    });

    it("passes avgTurnTimeMinutes to service", async () => {
      vi.mocked(waitlistService.create).mockResolvedValue({
        ...mockEntry,
        position: 3,
        estimatedWaitMinutes: 45,
      } as never);

      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          partySize: 4,
          guestName: "Carol",
          guestPhone: "555-9999",
          avgTurnTimeMinutes: 15,
        },
      });

      expect(response.statusCode).toBe(201);
      expect(waitlistService.create).toHaveBeenCalledWith(
        expect.objectContaining({ avgTurnTimeMinutes: 15 })
      );
    });

    it("returns 400 when required fields missing", async () => {
      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          // missing partySize, guestName, guestPhone
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 400 when guestName is blank", async () => {
      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          partySize: 2,
          guestName: "",
          guestPhone: "555-1234",
        },
      });

      expect(response.statusCode).toBe(400);
      expect(waitlistService.create).not.toHaveBeenCalled();
    });

    it("returns 400 when guestName is only spaces", async () => {
      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          partySize: 2,
          guestName: "   ",
          guestPhone: "555-1234",
        },
      });

      expect(response.statusCode).toBe(400);
      expect(waitlistService.create).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/v1/waitlist", () => {
    it("lists waiting entries for a venue", async () => {
      vi.mocked(waitlistService.listActive).mockResolvedValue([mockEntry, mockEntry2] as never);

      const response = await app.inject({
        method: "GET",
        url: `${WAITLIST_URL}?venueId=venue-1`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(2);
      expect(body.data[0].id).toBe("entry-1");
      expect(waitlistService.listActive).toHaveBeenCalledWith("venue-1");
    });

    it("serves live turnover estimates, not the stored join-time snapshot", async () => {
      vi.mocked(waitlistService.listActive).mockResolvedValue([mockEntry] as never);
      vi.mocked(waitlistService.withLiveEstimates).mockResolvedValueOnce([
        { ...mockEntry, estimatedWaitMinutes: 7 },
      ] as never);

      const response = await app.inject({
        method: "GET",
        url: `${WAITLIST_URL}?venueId=venue-1`,
        headers: AUTH_HEADERS,
      });

      expect(JSON.parse(response.body).data[0].estimatedWaitMinutes).toBe(7);
    });

    it("returns 400 when venueId missing", async () => {
      const response = await app.inject({
        method: "GET",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe("GET /api/v1/waitlist/:id", () => {
    it("returns single entry", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue(mockEntry as never);

      const response = await app.inject({
        method: "GET",
        url: `${WAITLIST_URL}/entry-1`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("entry-1");
    });

    it("serves a live turnover estimate for the single entry", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue(mockEntry as never);
      vi.mocked(waitlistService.withLiveEstimates).mockResolvedValueOnce([
        { ...mockEntry, estimatedWaitMinutes: 9 },
      ] as never);

      const response = await app.inject({
        method: "GET",
        url: `${WAITLIST_URL}/entry-1`,
        headers: AUTH_HEADERS,
      });

      expect(JSON.parse(response.body).data.estimatedWaitMinutes).toBe(9);
    });

    it("returns 404 when not found", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue(null);

      const response = await app.inject({
        method: "GET",
        url: `${WAITLIST_URL}/non-existent`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
    });
  });

  describe("PUT /api/v1/waitlist/:id/seat", () => {
    it("marks entry as seated and recalculates positions", async () => {
      vi.mocked(waitlistService.seat).mockResolvedValue({
        ...mockEntry,
        status: "seated",
      } as never);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/seat`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.status).toBe("seated");
      expect(waitlistService.seat).toHaveBeenCalledWith("entry-1", expect.any(Function));
    });

    const improved = {
      id: "entry-2",
      venueId: "venue-1",
      guestPhone: "+15550001111",
      guestName: "Bob",
      previousPosition: 4,
      newPosition: 2,
      estimatedWaitMinutes: 20,
    };

    it("notifies each party whose position improved, once, with their new estimate", async () => {
      vi.mocked(waitlistService.seat).mockImplementation((async (
        _id: string,
        onImproved?: (c: unknown[]) => void
      ) => {
        onImproved?.([improved]);
        return { ...mockEntry, status: "seated" };
      }) as never);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/seat`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      expect(app.waitlistNotifier.notifyPositionUpdate).toHaveBeenCalledTimes(1);
      expect(app.waitlistNotifier.notifyPositionUpdate).toHaveBeenCalledWith(improved);
    });

    it("does not fail the seat request when the position-update notification rejects", async () => {
      vi.mocked(app.waitlistNotifier.notifyPositionUpdate).mockRejectedValueOnce(
        new Error("sms down")
      );
      vi.mocked(waitlistService.seat).mockImplementation((async (
        _id: string,
        onImproved?: (c: unknown[]) => void
      ) => {
        onImproved?.([improved]);
        return { ...mockEntry, status: "seated" };
      }) as never);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/seat`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
    });

    it("returns 404 when entry not found", async () => {
      vi.mocked(waitlistService.seat).mockResolvedValue(null);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/bad-id/seat`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("PUT /api/v1/waitlist/:id/cancel", () => {
    it("marks entry as cancelled and recalculates positions", async () => {
      vi.mocked(waitlistService.cancel).mockResolvedValue({
        ...mockEntry,
        status: "cancelled",
      } as never);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/cancel`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.status).toBe("cancelled");
      expect(waitlistService.cancel).toHaveBeenCalledWith("entry-1", expect.any(Function));
    });

    it("notifies parties whose position improved after a cancel", async () => {
      vi.mocked(waitlistService.cancel).mockImplementation((async (
        _id: string,
        onImproved?: (c: unknown[]) => void
      ) => {
        onImproved?.([
          {
            id: "entry-3",
            venueId: "venue-1",
            guestPhone: "+15550002222",
            guestName: null,
            previousPosition: 5,
            newPosition: 3,
            estimatedWaitMinutes: null,
          },
        ]);
        return { ...mockEntry, status: "cancelled" };
      }) as never);

      await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/cancel`,
        headers: AUTH_HEADERS,
      });

      expect(app.waitlistNotifier.notifyPositionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ id: "entry-3", newPosition: 3, estimatedWaitMinutes: null })
      );
    });

    it("returns 404 when entry not found", async () => {
      vi.mocked(waitlistService.cancel).mockResolvedValue(null);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/bad-id/cancel`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("PUT /api/v1/waitlist/:id/expire", () => {
    it("marks entry as expired", async () => {
      vi.mocked(waitlistService.expire).mockResolvedValue({
        ...mockEntry,
        status: "expired",
      } as never);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/expire`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.status).toBe("expired");
      expect(waitlistService.expire).toHaveBeenCalledWith("entry-1");
    });

    it("returns 404 when entry not found", async () => {
      vi.mocked(waitlistService.expire).mockResolvedValue(null);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/bad-id/expire`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("PUT /api/v1/waitlist/:id/notify", () => {
    it("returns 200 and notifies the guest when entry exists", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue({
        ...mockEntry,
        guestEmail: "alice@example.com",
        notifiedChannel: "email",
        locale: "es-MX",
      } as never);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/notify`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("entry-1");
      expect(body.data.notifiedChannel).toBe("email");
      expect(app.waitlistNotifier.notifyTableReady).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "entry-1",
          guestEmail: "alice@example.com",
          venueId: "venue-1",
          locale: "es-MX",
        })
      );
    });

    it("returns 404 when entry not found", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue(null);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/bad-id/notify`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(404);
    });

    // #12443: the atomic transition can lose a race (another host's notify
    // won, or the entry stopped waiting meanwhile). The old 200-always
    // contract left the caller guessing from a timestamp; this answers a
    // coded 409 instead, naming which case happened.
    it("returns 409 coded already-notified when another host's notify won the race", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue({
        ...mockEntry,
        status: "notified",
      } as never);
      vi.mocked(app.waitlistNotifier.notifyTableReady).mockResolvedValueOnce(false);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/notify`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.code).toBe("already-notified");
    });

    it("returns 409 coded not-waiting when the entry stopped waiting meanwhile", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue({
        ...mockEntry,
        status: "cancelled",
      } as never);
      vi.mocked(app.waitlistNotifier.notifyTableReady).mockResolvedValueOnce(false);

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/notify`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.code).toBe("not-waiting");
    });

    it("returns 503 coded sms-not-configured when SMS adapter is missing (#12989)", async () => {
      const { SmsNotConfiguredError } = await import("../services/waitlist-notifier.js");
      vi.mocked(waitlistService.getById).mockResolvedValue(mockEntry as never);
      vi.mocked(app.waitlistNotifier.notifyTableReady).mockRejectedValueOnce(
        new SmsNotConfiguredError()
      );

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/notify`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        type: "about:blank",
        title: "Service Unavailable",
        status: 503,
        detail:
          "SMS notifications are not configured for this environment; the guest was not texted.",
        code: "sms-not-configured",
      });
    });

    it("returns 502 coded sms-delivery-failed when SMS delivery throws (#12989)", async () => {
      const { SmsDeliveryFailedError } = await import("../services/waitlist-notifier.js");
      vi.mocked(waitlistService.getById).mockResolvedValue(mockEntry as never);
      vi.mocked(app.waitlistNotifier.notifyTableReady).mockRejectedValueOnce(
        new SmsDeliveryFailedError()
      );

      const response = await app.inject({
        method: "PUT",
        url: `${WAITLIST_URL}/entry-1/notify`,
        headers: AUTH_HEADERS,
      });

      expect(response.statusCode).toBe(502);
      expect(response.json()).toEqual({
        type: "about:blank",
        title: "Bad Gateway",
        status: 502,
        detail: "Could not deliver the table-ready SMS; the guest was not texted.",
        code: "sms-delivery-failed",
      });
    });
  });

  describe("POST /api/v1/waitlist — phone validation", () => {
    it("returns 400 when guestPhone fails validation", async () => {
      const { validatePhone } = await import("../services/waitlist-notifier.js");
      vi.mocked(validatePhone).mockReturnValueOnce(false);

      const response = await app.inject({
        method: "POST",
        url: WAITLIST_URL,
        headers: AUTH_HEADERS,
        payload: {
          venueId: "venue-1",
          partySize: 2,
          guestName: "Alice",
          guestPhone: "123",
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  // Wire-contract pins for the routes' move onto typed endpoint definitions
  // (#9657): exact bodies, so a serializer or status change cannot pass unnoticed.
  describe("wire contract", () => {
    const JSON_TYPE = "application/json; charset=utf-8";
    // Every field set, with the nullable timestamps non-null and a null estimate.
    const notified = {
      ...mockEntry,
      id: "entry-9",
      estimatedWaitMinutes: null,
      status: "notified",
      notifiedAt: new Date("2026-05-25T10:30:00.000Z"),
      expiresAt: new Date("2026-05-25T10:35:00.000Z"),
    };
    const notifiedWire = {
      ...notified,
      guestEmail: null,
      notifiedChannel: null,
      notifiedAt: "2026-05-25T10:30:00.000Z",
      expiresAt: "2026-05-25T10:35:00.000Z",
      createdAt: "2026-05-25T10:00:00.000Z",
      updatedAt: "2026-05-25T10:00:00.000Z",
    };
    const plainWire = {
      ...mockEntry,
      guestEmail: null,
      notifiedChannel: null,
      createdAt: "2026-05-25T10:00:00.000Z",
      updatedAt: "2026-05-25T10:00:00.000Z",
    };

    const send = (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
      app.inject({ method, url, headers: AUTH_HEADERS, ...(payload ? { payload } : {}) });

    it("answers every success body field for field, null and dated fields included", async () => {
      vi.mocked(waitlistService.listActive).mockResolvedValueOnce([notified, mockEntry] as never);
      vi.mocked(waitlistService.getById).mockResolvedValueOnce(notified as never);
      vi.mocked(waitlistService.create).mockResolvedValueOnce(mockEntry as never);
      vi.mocked(waitlistService.seat).mockResolvedValueOnce(notified as never);
      vi.mocked(waitlistService.cancel).mockResolvedValueOnce(notified as never);
      vi.mocked(waitlistService.expire).mockResolvedValueOnce(notified as never);
      // notify re-reads the entry once for the 404 guard and once for the persisted state.
      vi.mocked(waitlistService.getById)
        .mockResolvedValueOnce(mockEntry as never)
        .mockResolvedValueOnce(notified as never);

      const cases = [
        [
          await send("GET", `${WAITLIST_URL}?venueId=venue-1`),
          200,
          { data: [notifiedWire, plainWire] },
        ],
        [await send("GET", `${WAITLIST_URL}/entry-9`), 200, { data: notifiedWire }],
        [
          await send("POST", WAITLIST_URL, {
            venueId: "venue-1",
            partySize: 3,
            guestName: "Alice",
            guestPhone: "555-1234",
          }),
          201,
          { data: plainWire },
        ],
        [await send("PUT", `${WAITLIST_URL}/entry-9/seat`), 200, { data: notifiedWire }],
        [await send("PUT", `${WAITLIST_URL}/entry-9/cancel`), 200, { data: notifiedWire }],
        [await send("PUT", `${WAITLIST_URL}/entry-9/expire`), 200, { data: notifiedWire }],
        [await send("PUT", `${WAITLIST_URL}/entry-9/notify`), 200, { data: notifiedWire }],
      ] as const;

      for (const [res, status, body] of cases) {
        expect(res.statusCode).toBe(status);
        expect(res.headers["content-type"]).toBe(JSON_TYPE);
        // Parsed JSON: the response schema's key order is not part of the contract (the
        // allowlist is, and `toEqual` fails on a dropped or extra key, null or absent).
        expect(res.json()).toEqual(body);
      }
    });

    it("answers an empty list", async () => {
      vi.mocked(waitlistService.listActive).mockResolvedValueOnce([]);
      const res = await send("GET", `${WAITLIST_URL}?venueId=venue-1`);
      expect(res.body).toBe(JSON.stringify({ data: [] }));
    });

    it("answers the exact 404 problem body of each by-id route", async () => {
      vi.mocked(waitlistService.getById).mockResolvedValue(null);
      vi.mocked(waitlistService.seat).mockResolvedValueOnce(null);
      vi.mocked(waitlistService.cancel).mockResolvedValueOnce(null);
      vi.mocked(waitlistService.expire).mockResolvedValueOnce(null);

      const responses = [
        await send("GET", `${WAITLIST_URL}/x`),
        await send("PUT", `${WAITLIST_URL}/x/notify`),
        await send("PUT", `${WAITLIST_URL}/x/seat`),
        await send("PUT", `${WAITLIST_URL}/x/cancel`),
        await send("PUT", `${WAITLIST_URL}/x/expire`),
      ];
      expect(responses.map((res) => res.statusCode)).toEqual([404, 404, 404, 404, 404]);
      expect(responses.map((res) => res.json())).toMatchInlineSnapshot(`
        [
          {
            "detail": "Waitlist entry not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
          {
            "detail": "Waitlist entry not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
          {
            "detail": "Waitlist entry not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
          {
            "detail": "Waitlist entry not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
          {
            "detail": "Waitlist entry not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
        ]
      `);
    });

    it("answers the exact 401 and 400 problem bodies", async () => {
      const unauthenticated = await app.inject({ method: "GET", url: `${WAITLIST_URL}?venueId=v` });
      expect(unauthenticated.statusCode).toBe(401);
      expect(unauthenticated.json()).toMatchInlineSnapshot(`
        {
          "detail": "Missing or invalid authorization header",
          "status": 401,
          "title": "Unauthorized",
          "type": "about:blank",
        }
      `);

      const badCreate = await send("POST", WAITLIST_URL, { venueId: "venue-1" });
      expect(badCreate.statusCode).toBe(400);
      expect(badCreate.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'partySize' must have required property 'partySize'",
          "instance": "/api/v1/waitlist",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      const badSize = await send("POST", WAITLIST_URL, {
        venueId: "venue-1",
        partySize: 0,
        guestName: "A",
        guestPhone: "555-1234",
      });
      expect(badSize.statusCode).toBe(400);
      expect(badSize.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'partySize' must be >= 1",
          "instance": "/api/v1/waitlist",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      const badQuery = await send("GET", WAITLIST_URL);
      expect(badQuery.statusCode).toBe(400);
      expect(badQuery.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'venueId' must have required property 'venueId'",
          "instance": "/api/v1/waitlist",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);
    });

    it("answers the exact 400 problem body of a rejected phone number", async () => {
      const { validatePhone } = await import("../services/waitlist-notifier.js");
      vi.mocked(validatePhone).mockReturnValueOnce(false);
      const res = await send("POST", WAITLIST_URL, {
        venueId: "venue-1",
        partySize: 2,
        guestName: "A",
        guestPhone: "123",
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Invalid phone number",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);
    });
  });
});

/**
 * Venue-authorization gap tests (docs/fixes/venue-scoped-routes, PR 2), pinned
 * against the pre-`venueScoped` routes so the migration has to keep every
 * status and problem `detail` byte-identical.
 */
describe("Waitlist Routes — venue authorization (ADR-020)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  const FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this venue",
  };

  let activeLookup: VenueMembershipLookup = async () => false;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
      services: { waitlistService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  function buildAs(permissions: string[], lookup: VenueMembershipLookup) {
    activeLookup = lookup;
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator", permissions }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  beforeEach(() => {
    activeLookup = async () => false;
    vi.clearAllMocks();
    vi.mocked(holdService.maybeCleanup).mockResolvedValue(false);
  });

  it("returns 403 with requireVenueAccess's body when a non-member lists a venue's waitlist", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "GET",
      url: `${WAITLIST_URL}?venueId=venue-1`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-1");
    expect(waitlistService.listActive).not.toHaveBeenCalled();
  });

  it("returns 200 when a member lists their venue's waitlist", async () => {
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-1");
    await buildAs(["staff"], lookup);
    vi.mocked(waitlistService.listActive).mockResolvedValue([mockEntry] as never);

    const response = await app.inject({
      method: "GET",
      url: `${WAITLIST_URL}?venueId=venue-1`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data[0].id).toBe("entry-1");
    expect(waitlistService.listActive).toHaveBeenCalledWith("venue-1");
  });

  it("returns 403 when a non-member adds to a venue's waitlist", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "POST",
      url: WAITLIST_URL,
      headers: { authorization: "Bearer t" },
      payload: { venueId: "venue-1", partySize: 2, guestName: "A", guestPhone: "555-1234" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(waitlistService.create).not.toHaveBeenCalled();
  });

  it("returns 403 when a non-member acts on an entry of another venue, scoped to the entry's venue", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "PUT",
      url: `${WAITLIST_URL}/entry-1/seat`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(resolveVenueId).toHaveBeenCalledWith("waitlist_entry", "entry-1");
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-1");
    expect(waitlistService.seat).not.toHaveBeenCalled();
  });

  it("returns 403, not 404, to a non-member probing an unknown entry", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    await buildAs(["staff"], lookup);
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: `${WAITLIST_URL}/missing`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("returns 404 with today's exact detail to an admin addressing an unknown entry", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["admin"], lookup);
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "PUT",
      url: `${WAITLIST_URL}/missing/expire`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Not Found",
      status: 404,
      detail: "Waitlist entry not found",
    });
    expect(waitlistService.expire).not.toHaveBeenCalled();
  });
});
