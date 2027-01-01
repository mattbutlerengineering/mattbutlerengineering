import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import { generateManageToken } from "../services/manage-token.js";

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

vi.mock("../services/reservation.js", () => ({
  reservationService: {
    getById: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    cancel: vi.fn(),
  },
}));

vi.mock("../services/venue.js", () => ({
  venueService: {
    list: vi.fn(),
    getById: vi.fn(),
    getBySlug: vi.fn(),
  },
  // buildApp eagerly composes defaultDomainServices, which now includes
  // venueGroupService; this suite never calls it.
  venueGroupService: {},
}));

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
// public-venues.test.ts's identical comment.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

import { reservationService } from "../services/reservation.js";

const makePendingReservation = () => ({
  id: "res_1",
  venueId: "venue_1",
  date: "2026-06-15",
  startTime: "19:00",
  endTime: "21:00",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: null,
  status: "PENDING",
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  guestId: null,
  userId: null,
  tableId: "table_1",
  table: null,
  createdAt: "2026-06-01T00:00:00Z",
  updatedAt: "2026-06-01T00:00:00Z",
});

describe("PATCH /public/v1/reservations/confirm", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("confirms PENDING reservation and returns HTML success", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    // the manage-token scope loads the reservation once
    vi.mocked(reservationService.getById).mockResolvedValueOnce(makePendingReservation() as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...makePendingReservation(),
      status: "CONFIRMED",
    } as never);

    const response = await app.inject({
      method: "PATCH",
      url: `/public/v1/reservations/confirm?token=${token}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain("confirmed");
    expect(reservationService.update).toHaveBeenCalledWith(
      "res_1",
      { status: "CONFIRMED" },
      { type: "guest", id: null }
    );
  });

  it("attributes the confirmation to the reservation's guest, never the manage token", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    const pending = { ...makePendingReservation(), guestId: "guest_1" };
    vi.mocked(reservationService.getById).mockResolvedValueOnce(pending as never);
    vi.mocked(reservationService.update).mockResolvedValueOnce({
      ...pending,
      status: "CONFIRMED",
    } as never);

    await app.inject({
      method: "PATCH",
      url: `/public/v1/reservations/confirm?token=${token}`,
    });

    const actor = vi.mocked(reservationService.update).mock.calls[0]![2];
    expect(actor).toEqual({ type: "guest", id: "guest_1" });
    expect(JSON.stringify(actor)).not.toContain(token);
  });

  it("returns success for already-CONFIRMED reservation (idempotent)", async () => {
    const token = generateManageToken("res_1", "jane@example.com");
    // the manage-token scope loads the reservation once: CONFIRMED
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...makePendingReservation(),
      status: "CONFIRMED",
    } as never);

    const response = await app.inject({
      method: "PATCH",
      url: `/public/v1/reservations/confirm?token=${token}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain("confirmed");
    expect(reservationService.update).not.toHaveBeenCalled();
  });

  it.each(["CANCELLED", "COMPLETED", "NO_SHOW"] as const)(
    "does not confirm a %s reservation and does not claim success",
    async (status) => {
      const token = generateManageToken("res_1", "jane@example.com");
      vi.mocked(reservationService.getById).mockResolvedValueOnce({
        ...makePendingReservation(),
        status,
      } as never);

      const response = await app.inject({
        method: "PATCH",
        url: `/public/v1/reservations/confirm?token=${token}`,
      });

      expect(response.statusCode).toBe(409);
      expect(response.headers["content-type"]).toContain("text/html");
      expect(response.body).not.toContain("Thanks for confirming");
      expect(reservationService.update).not.toHaveBeenCalled();
    }
  );

  it("returns 401 for invalid token (preHandler — RFC 7807)", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/public/v1/reservations/confirm?token=garbage",
    });

    expect(response.statusCode).toBe(401);
  });

  it("returns 410 for expired token (preHandler — RFC 7807)", async () => {
    const { createHmac } = await import("crypto");
    const secret = process.env.MANAGE_TOKEN_SECRET ?? "";
    const expiry = Date.now() - 1000;
    const payload = `res_1:jane@example.com:${expiry}`;
    const signature = createHmac("sha256", secret).update(payload).digest("hex");
    const expiredToken = Buffer.from(`${payload}:${signature}`).toString("base64url");

    const response = await app.inject({
      method: "PATCH",
      url: `/public/v1/reservations/confirm?token=${expiredToken}`,
    });

    expect(response.statusCode).toBe(410);
  });
});

describe("PATCH /public/v1/reservations/confirm — rate limiting", () => {
  it("has rate limiting configured at 10 req/min", async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    const freshApp = await buildApp({ logger: false });
    await freshApp.ready();

    // Send 11 requests — the 11th should be rate-limited
    const responses = [];
    for (let i = 0; i < 11; i++) {
      const response = await freshApp.inject({
        method: "PATCH",
        url: "/public/v1/reservations/confirm?token=garbage",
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
