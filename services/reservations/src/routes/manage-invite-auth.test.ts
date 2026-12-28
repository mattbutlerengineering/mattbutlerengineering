import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { generateManageToken } from "../services/manage-token.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

/**
 * Production registers the Auth0 plugin. These tests do too, and they do not
 * send `x-auth-bypass` (that header skips JWT verification whenever
 * AUTH_BYPASS_IN_TESTS is set, which is how the rest of this suite hides the
 * bug). jose rejects anything that is not a JWT — a manage token is an HMAC
 * bearer — so a hook that treats every Bearer as a JWT answers 401
 * "Invalid token" before the invite route runs.
 */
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

vi.mock("../services/reservation-invite.js", () => ({
  getInvitePublicView: vi.fn(),
  createInvite: vi.fn(),
  findLiveInviteByToken: vi.fn(),
  revokeInvitesForReservation: vi.fn(),
  hashInviteToken: vi.fn(),
  addInviteRsvp: vi.fn(),
  getInviteSummaryForReservation: vi.fn(),
}));

import { jwtVerify } from "jose";
import { reservationService } from "../services/reservation.js";
import { createInvite, getInviteSummaryForReservation } from "../services/reservation-invite.js";

const mockReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-07-10",
  startTime: "2026-07-10T22:00:00.000Z",
  endTime: "2026-07-10T23:30:00.000Z",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+1555000111",
  status: "CONFIRMED",
  notes: null,
  guestId: null,
  userId: null,
  tableId: null,
  table: null,
  guest: null,
  createdAt: "2026-06-01T00:00:00Z",
  updatedAt: "2026-06-01T00:00:00Z",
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

describe("manage invite with the production auth plugin", () => {
  let app: FastifyInstance;
  const saved = {
    authority: process.env.AUTH_AUTHORITY,
    audience: process.env.AUTH_AUDIENCE,
  };
  const token = () => generateManageToken("res_1", "jane@example.com");
  const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(jwtVerify).mockRejectedValue(new Error("Invalid token"));
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation as never);
  });

  afterAll(async () => {
    await app.close();
    if (saved.authority === undefined) delete process.env.AUTH_AUTHORITY;
    else process.env.AUTH_AUTHORITY = saved.authority;
    if (saved.audience === undefined) delete process.env.AUTH_AUDIENCE;
    else process.env.AUTH_AUDIENCE = saved.audience;
  });

  it("mints an invite from the manage token the booking client sends as Bearer", async () => {
    vi.mocked(createInvite).mockResolvedValue({ id: "inv_1", token: "venue_1.secret" });
    const manageToken = token();

    const res = await app.inject({
      method: "POST",
      url: "/public/v1/reservations/manage/invite",
      headers: bearer(manageToken),
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ data: { inviteToken: "venue_1.secret" } });
    expect(createInvite).toHaveBeenCalledWith({ venueId: "venue_1", reservationId: "res_1" });
    expect(res.body).not.toContain(manageToken);
    // The JWT verifier must not see this token. A mock that accepts every
    // bearer would otherwise hide the production 401.
    expect(jwtVerify).not.toHaveBeenCalled();
  });

  it("reads the RSVP summary with the same Bearer", async () => {
    vi.mocked(getInviteSummaryForReservation).mockResolvedValue({
      invited: true,
      confirmed: 2,
      declined: 1,
    });

    const res = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage/invite",
      headers: bearer(token()),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      data: { invited: true, confirmed: 2, declined: 1, partySize: 4 },
    });
    expect(jwtVerify).not.toHaveBeenCalled();
  });

  it("still accepts the manage token from the emailed link's query param", async () => {
    vi.mocked(createInvite).mockResolvedValue({ id: "inv_1", token: "venue_1.secret" });

    const res = await app.inject({
      method: "POST",
      url: `/public/v1/reservations/manage/invite?token=${token()}`,
    });

    expect(res.statusCode).toBe(201);
    expect(jwtVerify).not.toHaveBeenCalled();
  });

  it("still rejects a manage bearer the HMAC does not sign", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/public/v1/reservations/manage/invite",
      headers: bearer("not-a-manage-token"),
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().detail).toBe("Invalid or malformed token");
    expect(createInvite).not.toHaveBeenCalled();
    expect(jwtVerify).not.toHaveBeenCalled();
  });

  it("still rejects a non-JWT bearer on a staff route", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reservations",
      headers: bearer("not.a.jwt"),
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().detail).toBe("Invalid token");
    expect(jwtVerify).toHaveBeenCalled();
  });
});
