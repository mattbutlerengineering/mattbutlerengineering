import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type * as PartyCame from "../services/party-came.js";
import { partyCame } from "../services/party-came.js";
import type { DomainServices } from "../services/domain-services.js";
import type { FastifyInstance } from "fastify";
import { generateManageToken, verifyManageToken } from "../services/manage-token.js";
import { ManageReservationLookupSchema } from "@mbe/types";

vi.mock("../services/party-came.js", async (importOriginal) => ({
  ...(await importOriginal<typeof PartyCame>()),
  partyCame: vi.fn(async () => false),
}));

vi.mock("../notifications/index.js", () => {
  class MockResendNotificationAdapter {
    sendBookingConfirmation = vi.fn().mockResolvedValue(undefined);
    sendBookingReminder = vi.fn().mockResolvedValue(undefined);
    sendBookingModified = vi.fn().mockResolvedValue(undefined);
    sendBookingCancelled = vi.fn().mockResolvedValue(undefined);
  }
  class MockTwilioSmsAdapter {}
  class MockNotificationDispatcher {
    sendBookingConfirmation = vi.fn().mockResolvedValue(undefined);
    sendBookingReminder = vi.fn().mockResolvedValue(undefined);
    sendBookingModified = vi.fn().mockResolvedValue(undefined);
    sendBookingCancelled = vi.fn().mockResolvedValue(undefined);
  }
  return {
    ResendNotificationAdapter: MockResendNotificationAdapter,
    TwilioSmsAdapter: MockTwilioSmsAdapter,
    NotificationDispatcher: MockNotificationDispatcher,
  };
});

// Domain services are injected via buildApp({ services }) (issue #6772), so the
// migrated routes need no vi.mock of their service modules.
const reservationService = {
  getById: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  cancel: vi.fn(),
} as unknown as DomainServices["reservationService"];

const venueService = {
  list: vi.fn(),
  getById: vi.fn(),
  getBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];

const depositService = {
  getByReservationId: vi.fn().mockResolvedValue(null),
} as unknown as DomainServices["depositService"];

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: { send: vi.fn().mockResolvedValue({ id: "email_1" }) },
  })),
}));

// ADR-026 §3.3 item 4 / #5369 PR 8: `requireManageToken` and this route now
// resolve the reservation's venue via `resolveVenueId` — see
// public-venues.test.ts's identical comment. Resolves to `mockReservation
// .venueId`/`mockVenue.id` so both call sites' own service mocks stay in
// control of the actual test-case behavior.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

import { resolveVenueId } from "../services/resolve-venue.js";

vi.mock("../services/manage-rebook.js", () => ({
  loadVenueCancellation: vi.fn().mockResolvedValue(null),
}));

import { loadVenueCancellation } from "../services/manage-rebook.js";

vi.mock("../services/guest-signal.js", () => ({
  countGuestSignals: vi.fn().mockResolvedValue({ late: 0, arrived: 0 }),
}));

vi.mock("../services/venue-time-upgrade.js", () => ({
  venueTimeUpgradeService: {
    getManagedSummary: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("../services/time-upgrade-authorization.js", () => ({
  getTimeUpgradeEligibility: vi.fn().mockResolvedValue({
    eligible: false,
    reason: "TIME_UPGRADES_DISABLED",
    cutoffAt: "2026-06-15T17:00:00.000Z",
    notificationChannels: ["email"],
  }),
}));

import { getTimeUpgradeEligibility } from "../services/time-upgrade-authorization.js";

const mockReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-06-15",
  startTime: "19:00",
  endTime: "21:00",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+1555000111",
  status: "PENDING",
  notes: "Window seat please",
  cancellationReason: null,
  cancellationNote: null,
  guestId: null,
  userId: null,
  tableId: "table_1",
  table: null,
  createdAt: "2026-06-01T00:00:00Z",
  updatedAt: "2026-06-01T00:00:00Z",
};

const mockVenue = {
  id: "venue_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  settings: { phone: "+15035551234" },
};

describe("GET /public/v1/reservations/manage", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { reservationService, venueService, depositService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  it("resolves the venue and loads the reservation exactly once per request", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    vi.mocked(resolveVenueId).mockClear();
    vi.mocked(reservationService.getById).mockClear();
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.statusCode).toBe(200);
    expect(resolveVenueId).toHaveBeenCalledTimes(1);
    expect(reservationService.getById).toHaveBeenCalledTimes(1);
  });

  it("returns reservation + venue details for valid token", async () => {
    const token = generateManageToken("res_1", "jane@example.com");

    // the manage-token scope loads the reservation once
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.reservation.id).toBe("res_1");
    expect(body.data.reservation.guestName).toBe("Jane Doe");
    expect(body.data.reservation.partySize).toBe(4);
    expect(body.data.venue.name).toBe("The Oak Table");
    expect(body.data.venue.phone).toBe("+15035551234");

    // The bytes this handler sends, parsed by the same schema the guest page uses.
    // A hand-written client fixture that omits tonightNote hides a null the route sends.
    const parsed = ManageReservationLookupSchema.safeParse(body.data);
    expect(parsed.success ? parsed.data.venue?.tonightNote : parsed.error.issues).toBeNull();
    if (!parsed.success) return;
    expect(parsed.data.venueCancellation).toBeNull();
    expect(parsed.data.guestSignals).toEqual({ late: 0, arrived: 0 });
    expect(parsed.data.timeUpgradeEligibility).toEqual({
      eligible: false,
      reason: "TIME_UPGRADES_DISABLED",
      cutoffAt: "2026-06-15T17:00:00.000Z",
      notificationChannels: ["email"],
    });
    expect(getTimeUpgradeEligibility).toHaveBeenCalledWith({
      venueId: "venue_1",
      reservationId: "res_1",
    });
    expect(parsed.data.venue?.modificationCutoffHours).toBeNull();
    expect(parsed.data.venue?.maxPartySizeChange).toBeNull();
    expect(parsed.data.reservation).toMatchObject({
      id: "res_1",
      guestName: "Jane Doe",
      partySize: 4,
      status: "PENDING",
    });
  });

  it("omits venue.phone when the venue has no contact phone configured", async () => {
    const token = generateManageToken("res_1", "jane@example.com");

    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce({
      ...mockVenue,
      settings: {},
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.venue.phone).toBeUndefined();
  });

  it("exposes the guest modification limits on venue, null when unset", async () => {
    const token = generateManageToken("res_1", "jane@example.com");

    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce({
      ...mockVenue,
      settings: {
        guestModificationCutoffHours: 24,
        guestMaxPartySizeChange: 2,
        tonightNote: "Park on Elm St",
      },
    } as never);
    const configured = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });
    expect(configured.json().data.venue.modificationCutoffHours).toBe(24);
    expect(configured.json().data.venue.maxPartySizeChange).toBe(2);
    expect(configured.json().data.venue.tonightNote).toBe("Park on Elm St");

    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce({ ...mockVenue, settings: {} } as never);
    const unset = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });
    expect(unset.json().data.venue.modificationCutoffHours).toBeNull();
    expect(unset.json().data.venue.maxPartySizeChange).toBeNull();
    expect(unset.json().data.venue.tonightNote).toBeNull();
  });

  it("adds venueCancellation (refund status and offers) for a booking the venue cancelled", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    const cancelled = { ...mockReservation, status: "CANCELLED" };
    const venueCancellation = {
      refundStatus: "done",
      closureDate: "2026-11-05",
      closureMessage: "Closed for a private event",
      offers: [
        {
          id: "2026-11-05T01:30:00.000Z",
          date: "2026-11-04",
          startTime: "2026-11-05T01:30:00.000Z",
        },
      ],
    };
    vi.mocked(reservationService.getById).mockResolvedValueOnce(cancelled as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(loadVenueCancellation).mockResolvedValueOnce(venueCancellation as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.json().data.venueCancellation).toEqual(venueCancellation);
    expect(loadVenueCancellation).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "res_1" }),
      "venue_1"
    );
  });

  it("hands a rebooked booking's manage token to the guest once they have rebooked", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...mockReservation,
      status: "CANCELLED",
    } as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(loadVenueCancellation).mockResolvedValueOnce({
      refundStatus: "done",
      offers: [],
      rebooked: { reservationId: "res_2", startTime: "2026-11-08T02:00:00.000Z" },
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    const { rebooked, offers } = response.json().data.venueCancellation;
    expect(offers).toEqual([]);
    expect(rebooked.startTime).toBe("2026-11-08T02:00:00.000Z");
    expect(verifyManageToken(rebooked.manageToken)).toMatchObject({
      valid: true,
      reservationId: "res_2",
      guestEmail: "jane@example.com",
    });
  });

  it("hands a phone-only guest's rebooked booking a manage token signed with an empty email", async () => {
    const token = generateManageToken("res_1", "");
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...mockReservation,
      guestEmail: null,
      status: "CANCELLED",
    } as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(loadVenueCancellation).mockResolvedValueOnce({
      refundStatus: "done",
      offers: [],
      rebooked: { reservationId: "res_2", startTime: "2026-11-08T02:00:00.000Z" },
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.statusCode).toBe(200);
    const { rebooked } = response.json().data.venueCancellation;
    expect(verifyManageToken(rebooked.manageToken)).toMatchObject({
      valid: true,
      reservationId: "res_2",
      guestEmail: "",
    });
  });

  it("sends venueCancellation as null when the venue did not cancel", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.json().data.venueCancellation).toBeNull();
  });

  it.each([true, false])("says whether the party has sat down: %s (#15086)", async (came) => {
    vi.mocked(partyCame).mockResolvedValueOnce(came);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      amountCents: 5000,
      currency: "usd",
      status: "held",
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${generateManageToken("res_1", "jane@example.com")}`,
      remoteAddress: "10.0.0.2",
    });

    expect(response.json().data.partyCame).toBe(came);
  });

  it("exposes a guest-safe deposit projection when a deposit exists (#12872)", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      id: "dep_internal",
      reservationId: "res_1",
      amountCents: 5000,
      currency: "usd",
      status: "held",
      stripePaymentIntentId: "pi_secret_123",
      stripeCustomerId: "cus_secret_123",
      refundAmountCents: null,
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
      remoteAddress: "10.0.0.2",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.deposit).toEqual({
      status: "held",
      amountCents: 5000,
      currency: "usd",
      refundAmountCents: null,
      postCaptureRefundCents: null,
      upgradeFeeChargedCents: null,
    });
    expect(response.body).not.toContain("pi_secret_123");
    expect(response.body).not.toContain("dep_internal");
    expect(ManageReservationLookupSchema.safeParse(body.data).success).toBe(true);
  });

  it("sends how much of an applied deposit was already refunded (#15360)", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      id: "dep_internal",
      reservationId: "res_1",
      amountCents: 5000,
      currency: "usd",
      status: "applied",
      refundAmountCents: null,
      postCaptureRefundCents: 5000,
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
      remoteAddress: "10.0.0.2",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.deposit.postCaptureRefundCents).toBe(5000);
    expect(ManageReservationLookupSchema.safeParse(response.json().data).success).toBe(true);
  });

  it("returns 404 with a code extension when reservation not found", async () => {
    const token = generateManageToken("res_nonexistent", "jane@example.com");

    // the manage-token scope loads the reservation once
    vi.mocked(reservationService.getById).mockResolvedValueOnce(null as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().title).toBe("Reservation Not Found");
    expect(response.json().code).toBe("RESERVATION_NOT_FOUND");
  });
});

describe("GET /public/v1/reservations/manage — rate limiting", () => {
  it("has rate limiting configured at 10 req/min", async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    const freshApp = await buildApp({
      logger: false,
      services: { reservationService, venueService },
    });
    await freshApp.ready();

    // Send 11 requests — the 11th should be rate-limited
    const responses = [];
    for (let i = 0; i < 11; i++) {
      const response = await freshApp.inject({
        method: "GET",
        url: "/public/v1/reservations/manage?token=garbage-token",
      });
      responses.push(response);
    }

    await freshApp.close();

    // First 10 return 401 (invalid token), 11th should be rate limited
    for (let i = 0; i < 10; i++) {
      const response = responses[i];
      if (!response) throw new Error(`expected response at index ${i}`);
      expect(response.statusCode).toBe(401);
    }
    const eleventh = responses[10];
    if (!eleventh) throw new Error("expected an 11th response");
    expect(eleventh.statusCode).toBe(429);
  });
});
