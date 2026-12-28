import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { generateManageToken } from "../services/manage-token.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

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
  venueService: { list: vi.fn(), getById: vi.fn(), getBySlug: vi.fn(), getPolicyById: vi.fn() },
  venueGroupService: {},
}));

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

vi.mock("../services/time-upgrade-authorization.js", () => ({
  createTimeUpgradeAuthorization: vi.fn(),
  getTimeUpgradeAuthorizations: vi.fn(),
  revokeTimeUpgradeAuthorization: vi.fn(),
}));

import { reservationService } from "../services/reservation.js";
import {
  createTimeUpgradeAuthorization,
  getTimeUpgradeAuthorizations,
  revokeTimeUpgradeAuthorization,
} from "../services/time-upgrade-authorization.js";

const mockReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-07-10",
  startTime: "2026-07-10T23:00:00.000Z",
  endTime: "2026-07-11T00:30:00.000Z",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+1555000111",
  status: "CONFIRMED",
  notes: null,
  guestId: null,
  userId: null,
  tableId: "tbl_1",
  table: null,
  guest: null,
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
};

const mockAuth = {
  id: "rtua_1",
  venueId: "venue_1",
  reservationId: "res_1",
  status: "ACTIVE" as const,
  explicitOptIn: true as const,
  serviceDate: "2026-07-10",
  originalStartTime: "2026-07-10T23:00:00.000Z",
  originalEndTime: "2026-07-11T00:30:00.000Z",
  targetStartTime: "2026-07-10T22:00:00.000Z",
  targetEndTime: "2026-07-10T23:30:00.000Z",
  targetLocalTime: "18:00",
  ianaTimezone: "America/New_York",
  partySize: 4,
  durationMinutes: 90,
  version: 1,
  authorizedAt: "2026-07-01T12:00:00.000Z",
  expiresAt: "2026-07-10T20:00:00.000Z",
  withdrawnAt: null,
  withdrawalReason: null,
  expiredAt: null,
  expiredReason: null,
  consumedAt: null,
  createdAt: "2026-07-01T12:00:00.000Z",
  updatedAt: "2026-07-01T12:00:00.000Z",
};

const validBody = {
  explicitOptIn: true,
  serviceDate: "2026-07-10",
  originalStartTime: "2026-07-10T23:00:00.000Z",
  targetStartTime: "2026-07-10T22:00:00.000Z",
  targetLocalTime: "18:00",
  partySize: 4,
  durationMinutes: 90,
  expiresAt: "2026-07-10T20:00:00.000Z",
};

function stubNotifications(): never {
  return {
    sendBookingConfirmation: vi.fn().mockResolvedValue(undefined),
    sendBookingReminder: vi.fn().mockResolvedValue(undefined),
    sendBookingModified: vi.fn().mockResolvedValue(undefined),
    sendBookingCancelled: vi.fn().mockResolvedValue(undefined),
    sendWinBack: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationDispatcher as never;
}

function stubJobs(): JobsPort {
  return {
    schedule: vi.fn().mockResolvedValue("job"),
    cancel: vi.fn().mockResolvedValue(false),
  };
}

describe("manage-token time-upgrade authorization routes", () => {
  let app: FastifyInstance;
  const token = () => generateManageToken("res_1", "jane@example.com");

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation as never);
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  describe("POST /public/v1/reservations/manage/time-upgrade", () => {
    it("creates an authorization and returns 201", async () => {
      vi.mocked(createTimeUpgradeAuthorization).mockResolvedValue({
        ok: true,
        authorization: mockAuth,
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        headers: { authorization: `Bearer ${token()}` },
        payload: validBody,
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ data: mockAuth });
      expect(createTimeUpgradeAuthorization).toHaveBeenCalledWith(
        expect.objectContaining({
          venueId: "venue_1",
          reservationId: "res_1",
          explicitOptIn: true,
          serviceDate: "2026-07-10",
        })
      );
    });

    it("rejects explicitOptIn: false with 400 Problem Details", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        headers: { authorization: `Bearer ${token()}` },
        payload: { ...validBody, explicitOptIn: false },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({
        type: "about:blank",
        status: 400,
        title: expect.any(String),
        detail: expect.any(String),
      });
      expect(createTimeUpgradeAuthorization).not.toHaveBeenCalled();
    });

    it("rejects missing, invalid, and wrong-owner tokens", async () => {
      const missing = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        payload: validBody,
      });
      expect(missing.statusCode).toBe(400);

      const invalid = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        headers: { authorization: "Bearer not-a-token" },
        payload: validBody,
      });
      expect(invalid.statusCode).toBe(401);

      const wrongOwner = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        headers: { authorization: `Bearer ${generateManageToken("res_1", "other@example.com")}` },
        payload: validBody,
      });
      expect(wrongOwner.statusCode).toBe(403);
    });

    it("maps service refusals to RFC 7807 Problem Details", async () => {
      vi.mocked(createTimeUpgradeAuthorization).mockResolvedValue({
        ok: false,
        status: 422,
        code: "EXCLUDED_DEPOSIT",
        title: "Not Eligible",
        detail: "Reservations with deposits are not eligible for time upgrades",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        headers: { authorization: `Bearer ${token()}` },
        payload: validBody,
      });

      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({
        type: "about:blank",
        status: 422,
        title: "Not Eligible",
        code: "EXCLUDED_DEPOSIT",
      });
    });

    it("returns RFC 7807 409 Conflict when venue timeUpgradeMode is DISABLED or OBSERVATION (#13625)", async () => {
      vi.mocked(createTimeUpgradeAuthorization).mockResolvedValue({
        ok: false,
        status: 409,
        code: "TIME_UPGRADES_DISABLED",
        title: "Time Upgrades Unavailable",
        detail: "Time upgrades are not currently enabled for this venue",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/reservations/manage/time-upgrade",
        headers: { authorization: `Bearer ${token()}` },
        payload: validBody,
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        type: "about:blank",
        status: 409,
        title: "Time Upgrades Unavailable",
        code: "TIME_UPGRADES_DISABLED",
      });
    });
  });

  describe("GET /public/v1/reservations/manage/time-upgrade", () => {
    it("returns active authorization and withdrawal history", async () => {
      vi.mocked(getTimeUpgradeAuthorizations).mockResolvedValue({
        active: mockAuth,
        history: [mockAuth],
      });

      const res = await app.inject({
        method: "GET",
        url: `/public/v1/reservations/manage/time-upgrade?token=${token()}`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { active: mockAuth, history: [mockAuth] } });
      expect(getTimeUpgradeAuthorizations).toHaveBeenCalledWith({
        venueId: "venue_1",
        reservationId: "res_1",
      });
    });
  });

  describe("DELETE /public/v1/reservations/manage/time-upgrade/:authorizationId", () => {
    it("revokes an authorization and preserves withdrawal metadata", async () => {
      const withdrawn = {
        ...mockAuth,
        status: "WITHDRAWN" as const,
        version: 2,
        withdrawnAt: "2026-07-02T12:00:00.000Z",
        withdrawalReason: "No longer needed",
      };
      vi.mocked(revokeTimeUpgradeAuthorization).mockResolvedValue({
        ok: true,
        alreadyWithdrawn: false,
        authorization: withdrawn,
      });

      const res = await app.inject({
        method: "DELETE",
        url: "/public/v1/reservations/manage/time-upgrade/rtua_1",
        headers: { authorization: `Bearer ${token()}` },
        payload: { reason: "No longer needed", expectedVersion: 1 },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: withdrawn });
      expect(revokeTimeUpgradeAuthorization).toHaveBeenCalledWith({
        venueId: "venue_1",
        reservationId: "res_1",
        authorizationId: "rtua_1",
        reason: "No longer needed",
        expectedVersion: 1,
      });
    });

    it("returns 409 Problem Details when revocation loses to consumption", async () => {
      vi.mocked(revokeTimeUpgradeAuthorization).mockResolvedValue({
        ok: false,
        status: 409,
        code: "TIME_UPGRADE_ALREADY_CONSUMED",
        title: "Already Used",
        detail: "This authorization has already been consumed",
      });

      const res = await app.inject({
        method: "DELETE",
        url: "/public/v1/reservations/manage/time-upgrade/rtua_1",
        headers: { authorization: `Bearer ${token()}` },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        status: 409,
        code: "TIME_UPGRADE_ALREADY_CONSUMED",
      });
    });
  });
});
