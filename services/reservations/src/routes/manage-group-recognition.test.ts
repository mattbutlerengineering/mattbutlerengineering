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

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

vi.mock("../services/group-guest-consent.js", () => ({
  getGroupGuestConsentStatus: vi.fn(),
  grantGroupGuestConsent: vi.fn(),
  resolveVenueGroupForConsent: vi.fn(),
  revokeGroupGuestConsent: vi.fn(),
  lookupSiblingGroupRecognition: vi.fn().mockResolvedValue(null),
}));

import { reservationService } from "../services/reservation.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import {
  getGroupGuestConsentStatus,
  grantGroupGuestConsent,
  resolveVenueGroupForConsent,
  revokeGroupGuestConsent,
} from "../services/group-guest-consent.js";

const mockReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-12-30",
  startTime: "2026-12-30T22:00:00.000Z",
  endTime: "2026-12-30T23:30:00.000Z",
  partySize: 2,
  guestName: "Alice Doe",
  guestEmail: "alice@example.com",
  guestPhone: "+15550001111",
  status: "CONFIRMED",
  notes: null,
  guestId: null,
  userId: null,
  tableId: "tbl_1",
  table: null,
  guest: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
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

describe("manage group recognition routes (#13703)", () => {
  let app: FastifyInstance;
  const token = () => generateManageToken("res_1", "alice@example.com");
  const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

  beforeAll(async () => {
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation as never);
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET returns consent status for a valid manage token", async () => {
    vi.mocked(getGroupGuestConsentStatus).mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: false,
      consentedAt: null,
      revokedAt: null,
    });

    const res = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage/group-recognition",
      headers: bearer(token()),
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      data: {
        available: true,
        groupName: "Harbor Group",
        consented: false,
        consentedAt: null,
        revokedAt: null,
      },
    });
  });

  it("GET rejects missing and invalid manage tokens", async () => {
    const missing = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage/group-recognition",
    });
    expect(missing.statusCode).toBe(400);

    const invalid = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage/group-recognition?token=not-a-token",
    });
    expect(invalid.statusCode).toBe(401);
  });

  it("POST grants consent when group recognition is enabled", async () => {
    const consentedAt = "2026-12-25T12:00:00.000Z";
    vi.mocked(resolveVenueGroupForConsent).mockResolvedValueOnce({
      venueGroupId: "grp_1",
      groupName: "Harbor Group",
      enabled: true,
    });
    vi.mocked(grantGroupGuestConsent).mockResolvedValueOnce({
      consentedAt,
      revokedAt: null,
    });

    const res = await app.inject({
      method: "POST",
      url: "/public/v1/reservations/manage/group-recognition",
      headers: bearer(token()),
    });

    expect(res.statusCode).toBe(200);
    expect(grantGroupGuestConsent).toHaveBeenCalledWith({
      venueGroupId: "grp_1",
      guestEmail: "alice@example.com",
    });
    expect(JSON.parse(res.body)).toEqual({
      data: {
        available: true,
        groupName: "Harbor Group",
        consented: true,
        consentedAt,
        revokedAt: null,
      },
    });
  });

  it("POST returns 409 when group recognition is disabled", async () => {
    vi.mocked(resolveVenueGroupForConsent).mockResolvedValueOnce({
      venueGroupId: "grp_1",
      groupName: "Harbor Group",
      enabled: false,
    });

    const res = await app.inject({
      method: "POST",
      url: "/public/v1/reservations/manage/group-recognition",
      headers: bearer(token()),
    });

    expect(res.statusCode).toBe(409);
    expect(grantGroupGuestConsent).not.toHaveBeenCalled();
  });

  it("POST returns 409 for phone-only reservations without email", async () => {
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...mockReservation,
      guestEmail: null,
    } as never);
    const phoneOnlyToken = generateManageToken("res_1", "");

    const res = await app.inject({
      method: "POST",
      url: "/public/v1/reservations/manage/group-recognition",
      headers: bearer(phoneOnlyToken),
    });

    expect(res.statusCode).toBe(409);
    expect(grantGroupGuestConsent).not.toHaveBeenCalled();
  });

  it("DELETE revokes consent immediately and returns updated status", async () => {
    const revokedAt = "2026-12-25T13:00:00.000Z";
    vi.mocked(resolveVenueGroupForConsent).mockResolvedValueOnce({
      venueGroupId: "grp_1",
      groupName: "Harbor Group",
      enabled: true,
    });
    vi.mocked(revokeGroupGuestConsent).mockResolvedValueOnce({
      revoked: true,
      revokedAt,
    });
    vi.mocked(getGroupGuestConsentStatus).mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: false,
      consentedAt: "2026-12-25T12:00:00.000Z",
      revokedAt,
    });

    const res = await app.inject({
      method: "DELETE",
      url: "/public/v1/reservations/manage/group-recognition",
      headers: bearer(token()),
    });

    expect(res.statusCode).toBe(200);
    expect(revokeGroupGuestConsent).toHaveBeenCalledWith({
      venueGroupId: "grp_1",
      guestEmail: "alice@example.com",
    });
    expect(JSON.parse(res.body)).toEqual({
      data: {
        available: true,
        groupName: "Harbor Group",
        consented: false,
        consentedAt: "2026-12-25T12:00:00.000Z",
        revokedAt,
      },
    });
  });

  it("DELETE returns inactive status cleanly when reservation has no group", async () => {
    vi.mocked(resolveVenueGroupForConsent).mockResolvedValueOnce(null);

    const res = await app.inject({
      method: "DELETE",
      url: "/public/v1/reservations/manage/group-recognition",
      headers: bearer(token()),
    });

    expect(res.statusCode).toBe(200);
    expect(revokeGroupGuestConsent).not.toHaveBeenCalled();
    expect(JSON.parse(res.body)).toEqual({
      data: {
        available: false,
        groupName: null,
        consented: false,
        consentedAt: null,
        revokedAt: null,
      },
    });
  });
});
