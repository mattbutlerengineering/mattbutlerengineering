import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import {
  GUEST_EMAIL_MAX_LENGTH,
  GUEST_NAME_MAX_LENGTH,
  GUEST_NOTES_MAX_LENGTH,
  GUEST_PHONE_MAX_LENGTH,
} from "@mbe/types";

/** A syntactically valid email of exactly `length` characters. */
function emailOfLength(length: number): string {
  const domain = "@example.com";
  return "a".repeat(length - domain.length) + domain;
}
import type { DomainServices } from "../services/domain-services.js";

// Domain services are injected via buildApp({ services }) (issue #6771), so the
// migrated public routes need no vi.mock of their service modules.
const holdService = {
  create: vi.fn(),
  release: vi.fn(),
  confirm: vi.fn(),
  getById: vi.fn(),
  getVenueId: vi.fn(),
  peekSlot: vi.fn().mockResolvedValue(null),
  maybeCleanup: vi.fn(),
  cleanupExpired: vi.fn(),
} as unknown as DomainServices["holdService"];
const reservationService = { getById: vi.fn() } as unknown as DomainServices["reservationService"];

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
vi.mock("../services/member-token.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  verifyMemberToken: vi.fn(),
}));
vi.mock("../services/guest-link.js", () => ({
  resolveGuestLink: vi.fn().mockResolvedValue({ ok: true, guestId: null }),
}));
vi.mock("../services/confirm-hold.js", () => ({
  confirmHold: vi.fn(),
}));
vi.mock("../services/manage-rebook-deps.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  rebookRequiresDeposit: vi.fn().mockResolvedValue(false),
}));
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
// ADR-026 §3.3 item 3 / #5369 PR 8: the public hold routes now resolve the
// venue via `resolveVenueId` rather than `venueService.getBySlug` — see
// public-venues.test.ts's identical comment. Resolves to `mockVenue.id` (not
// a placeholder) so the hold-ownership `hold.venueId !== venueId` comparison
// still behaves for the existing `mockHold` fixture below.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));
vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

import { generateManageToken, verifyManageToken } from "../services/manage-token.js";
import { venueService } from "../services/venue.js";
import { resolveGuestLink } from "../services/guest-link.js";
import { confirmHold } from "../services/confirm-hold.js";
import { verifyMemberToken } from "../services/member-token.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import {
  getActiveHoldCount,
  incrementHoldCount,
  resetRateLimitState,
  MAX_ACTIVE_HOLDS,
} from "../middleware/public-rate-limit.js";

const mockVenue = {
  id: "venue_1",
  venueGroupId: "group_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const mockHold = {
  id: "hold_1",
  venueId: "venue_1",
  tableId: "table_1",
  date: "2026-06-15",
  startTime: "2026-06-15T19:00:00Z",
  endTime: "2026-06-15T21:00:00Z",
  partySize: 4,
  sessionId: "sess_1",
  expiresAt: "2026-06-15T19:10:00Z",
  createdAt: "2026-06-15T18:50:00Z",
};

describe("POST /public/v1/venues/:slug/holds", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { holdService, reservationService } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
  });

  it("creates a hold and returns 201", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.id).toBe("hold_1");
  });

  describe("with the manage link of the booking being changed (#14304)", () => {
    const booking = {
      id: "res_own",
      venueId: "venue_1",
      guestEmail: "ada@example.com",
      endTime: new Date(Date.now() + 3_600_000).toISOString(),
    };
    const holdWith = async (token: string, stored: object | null = booking) => {
      vi.mocked(reservationService.getById).mockReset();
      vi.mocked(reservationService.getById).mockResolvedValueOnce(stored as never);
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });
      const response = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds",
        headers: { authorization: `Bearer ${token}` },
        payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
      });
      expect(response.statusCode).toBe(201);
      return vi.mocked(holdService.create).mock.lastCall![2];
    };
    const own = generateManageToken("res_own", "ada@example.com");

    it("does not let that booking block the new hold", async () => {
      expect(await holdWith(own)).toMatchObject({ excludeReservationId: "res_own" });
    });

    it.each([
      ["a link nobody signed", "res_own", booking],
      ["another guest's email", generateManageToken("res_own", "eve@example.com"), booking],
      ["a booking at another venue", own, { ...booking, venueId: "venue_2" }],
      ["a booking that is gone", own, null],
    ])("takes an ordinary hold for %s", async (_, token, stored) => {
      expect(await holdWith(token, stored)).not.toHaveProperty("excludeReservationId");
    });
  });

  it("releases holds that ran out, and their deposits, before taking a new one", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
    });

    expect(holdService.cleanupExpired).toHaveBeenCalledTimes(1);
    expect(holdService.cleanupExpired).toHaveBeenCalledWith("venue_1");
    expect(vi.mocked(holdService.cleanupExpired).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(holdService.create).mock.invocationCallOrder[0]!
    );
  });

  it("still takes the hold when releasing the expired ones fails", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.cleanupExpired).mockRejectedValueOnce(new Error("stripe down"));
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
    });

    expect(response.statusCode).toBe(201);
  });

  it("forwards a chosen tableId to the hold service", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4, tableId: "table-7" },
    });

    expect(response.statusCode).toBe(201);
    expect(holdService.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ tableId: "table-7" }),
      expect.any(String),
      expect.anything()
    );
  });

  it("leaves tableId out of the hold request when the guest names none", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
    });

    const request = vi.mocked(holdService.create).mock.lastCall?.[0];
    expect(request).not.toHaveProperty("tableId");
  });

  it('rejects an empty tableId ("") with 400', async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4, tableId: "" },
    });

    expect(response.statusCode).toBe(400);
    expect(holdService.create).not.toHaveBeenCalled();
  });

  it("returns 409 when slot is unavailable", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "unavailable", detail: "No tables available" },
    });

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    expect(response.statusCode).toBe(409);
  });

  it("returns 422 outside-availability when the booking gate refuses the slot", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({
      success: false,
      refusal: {
        kind: "gate_rejected",
        rejection: { code: "outside-availability", reason: "closed", message: "Private event" },
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      type: "about:blank",
      status: 422,
      title: "Outside Availability",
      detail: "Private event",
      code: "outside-availability",
      reason: "closed",
    });
  });

  it("returns an RFC 7807 problem-details body for a 409 (ADR-008)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.create).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "unavailable", detail: "No tables available" },
    });

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    const body = response.json();
    expect(body).toMatchObject({
      type: "about:blank",
      title: expect.any(String),
      status: 409,
      detail: "No tables available",
    });
    expect(body).not.toHaveProperty("success");
  });

  it("returns 404 for unknown venue", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/fake/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    expect(response.statusCode).toBe(404);
  });

  it("returns an RFC 7807 problem-details body for a 404 (ADR-008)", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/fake/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    const body = response.json();
    expect(body).toMatchObject({
      type: "about:blank",
      title: expect.any(String),
      status: 404,
    });
    expect(body.detail).toContain("fake");
    expect(body).not.toHaveProperty("success");
  });

  it("returns an RFC 7807 problem-details body for a 429 (ADR-008)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
    vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: mockHold });

    for (let i = 0; i < MAX_ACTIVE_HOLDS; i++) {
      const created = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds",
        payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
      });
      expect(created.statusCode).toBe(201);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

    const body = blocked.json();
    expect(body).toMatchObject({
      type: "about:blank",
      title: expect.any(String),
      status: 429,
    });
    expect(body).not.toHaveProperty("success");
  });

  it("rejects an empty {} payload with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
  });

  it('rejects a malformed date ("x") with 400 before touching availability (#7696)', async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "x", startTime: "19:00", partySize: 2 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ type: expect.any(String), status: 400 });
    expect(holdService.create).not.toHaveBeenCalled();
  });

  it("rejects an impossible calendar date (2026-02-31) with 400 before touching availability", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-02-31", startTime: "19:00", partySize: 2 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ type: expect.any(String), status: 400 });
    expect(holdService.create).not.toHaveBeenCalled();
  });

  it("rejects a payload missing partySize with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects a non-positive partySize with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 0 },
    });

    expect(response.statusCode).toBe(400);
  });

  describe("a retried public hold confirm (#15066)", () => {
    const booked = {
      id: "res_1",
      venueId: "venue_1",
      status: "CONFIRMED",
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      guestPhone: null,
      guestId: null,
      notes: null,
    };
    const PAYLOAD = { guestName: "Jane Doe", guestEmail: "jane@example.com" };
    beforeEach(() => {
      resetRateLimitState();
      vi.mocked(confirmHold).mockReset();
      vi.mocked(confirmHold).mockResolvedValue({
        success: true,
        reservation: booked as never,
        replayed: true,
      });
    });

    const retry = (payload: object = PAYLOAD) =>
      app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds/hold_1/confirm",
        headers: { "x-session-id": "sess_1" },
        payload,
      });

    it("answers like the first success, with a fresh manage token, freeing no hold slot", async () => {
      incrementHoldCount("127.0.0.1");

      const response = await retry();

      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        data: { id: "res_1", guestEmail: "jane@example.com" },
        depositRequired: false,
      });
      expect(verifyManageToken(response.json().manageToken)).toMatchObject({
        valid: true,
        reservationId: "res_1",
        guestEmail: "jane@example.com",
      });
      expect(getActiveHoldCount("127.0.0.1")).toBe(1);
    });

    it("shows no contact and mints no token when the retry typed something else", async () => {
      const response = await retry({ ...PAYLOAD, guestName: "Mallory" });

      expect(response.statusCode).toBe(201);
      expect(response.json().manageToken).toBeUndefined();
      expect(response.json().data).toMatchObject({ guestName: null, guestEmail: null });
    });

    // The row is read as it is now, so it can carry what staff wrote after the first confirm.
    it("leaves out why staff cancelled, and the notes too when the retry typed something else", async () => {
      vi.mocked(confirmHold).mockResolvedValue({
        success: true,
        reservation: {
          ...booked,
          status: "CANCELLED",
          notes: "Window seat",
          occasion: "BIRTHDAY",
          seatingPreference: "INDOOR",
          cancellationReason: "OTHER",
          cancellationNote: "Written by staff",
        } as never,
        replayed: true,
      });

      const own = (await retry()).json().data;
      expect(own).toMatchObject({ status: "CANCELLED", notes: "Window seat" });
      expect(own).toMatchObject({ cancellationReason: null, cancellationNote: null });

      const other = (await retry({ ...PAYLOAD, guestName: "Mallory" })).json().data;
      expect(other).toMatchObject({
        status: "CANCELLED",
        notes: null,
        occasion: null,
        seatingPreference: null,
        cancellationReason: null,
        cancellationNote: null,
      });
    });
  });
});

describe("DELETE /public/v1/venues/:slug/holds/:holdId", () => {
  let app: FastifyInstance;
  const depositService = {
    getByHoldId: vi.fn().mockResolvedValue(null),
    getById: vi.fn(),
    refund: vi.fn(),
  };

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: {
        holdService,
        depositService: depositService as unknown as DomainServices["depositService"],
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
    depositService.getByHoldId.mockResolvedValue(null);
    vi.mocked(holdService.getVenueId).mockResolvedValue("venue_1");
    vi.mocked(holdService.peekSlot).mockResolvedValue(null);
  });

  it("returns 401 when the x-session-id header is missing (no ID-only release)", async () => {
    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
    });

    expect(response.statusCode).toBe(401);
    // A missing capability token must never fall through to a release attempt.
    expect(holdService.release).not.toHaveBeenCalled();
  });

  it("releases a hold by session ownership and returns 204", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    vi.mocked(holdService.release).mockResolvedValueOnce(true);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(holdService.release).toHaveBeenCalledWith("hold_1", "sess_1");
  });

  // #8039: the route is now wrapped in publicVenueScoped, matching its
  // GET/POST siblings — an unknown slug must 404 before ever touching the hold.
  it("returns 404 for an unknown venue slug without releasing", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/fake/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(404);
    expect(holdService.release).not.toHaveBeenCalled();
  });

  // The wrong session id is still the real authorization check (#8039):
  // `release` matches on { id, sessionId } and no-ops (count: 0 -> false)
  // rather than throwing, so the response stays the family's idempotent 204,
  // but the hold itself is never actually released.
  it("still fails to release when the session id does not match the hold", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    vi.mocked(holdService.release).mockResolvedValueOnce(false);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "not-my-session" },
    });

    expect(response.statusCode).toBe(204);
    expect(holdService.release).toHaveBeenCalledWith("hold_1", "not-my-session");
  });

  // #8039: `reservation_holds` has no RLS policy and `release` filters only
  // on { id, sessionId }, not venueId — so a known-but-mismatched slug (one
  // that resolves to a different venue than the hold's own) must not break
  // the happy path for a legitimate owning session. Wrapping in
  // publicVenueScoped is a consistency fix, not a new venue filter.
  it("releases via a mismatched but resolvable slug (no regression)", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    vi.mocked(holdService.release).mockResolvedValueOnce(true);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/some-other-venue/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(holdService.release).toHaveBeenCalledWith("hold_1", "sess_1");
  });

  it("returns 204 without calling peekSlot, getById, or release when hold belongs to another venue", async () => {
    vi.mocked(holdService.getVenueId).mockResolvedValueOnce("venue_other");

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(holdService.peekSlot).not.toHaveBeenCalled();
    expect(holdService.getById).not.toHaveBeenCalled();
    expect(holdService.release).not.toHaveBeenCalled();
  });

  it("returns 204 without calling peekSlot, getById, or release when hold does not exist", async () => {
    vi.mocked(holdService.getVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_missing",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(holdService.peekSlot).not.toHaveBeenCalled();
    expect(holdService.getById).not.toHaveBeenCalled();
    expect(holdService.release).not.toHaveBeenCalled();
  });

  it("decrements the active-hold counter on release, unblocking a rate-limited guest", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
    vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: mockHold });

    // Fill up to the active-hold cap.
    for (let i = 0; i < MAX_ACTIVE_HOLDS; i++) {
      const created = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds",
        payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
      });
      expect(created.statusCode).toBe(201);
    }

    // Next create is rate-limited — the exact symptom of the bug.
    const blocked = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });
    expect(blocked.statusCode).toBe(429);

    // Releasing a hold with a valid session decrements the counter.
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    vi.mocked(holdService.release).mockResolvedValueOnce(true);
    const released = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });
    expect(released.statusCode).toBe(204);

    // A new create now succeeds again (previously stuck until expiry).
    const afterRelease = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });
    expect(afterRelease.statusCode).toBe(201);
  });
});
const HOLD_URL = "/public/v1/venues/the-oak-table/holds/hold_1";
const CONFIRM_URL = `${HOLD_URL}/confirm`;

const mockReservation = {
  id: "res_1",
  date: "2026-06-15",
  startTime: "2026-06-15T19:00:00.000Z",
  endTime: "2026-06-15T21:00:00.000Z",
  partySize: 4,
  status: "CONFIRMED" as const,
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  occasion: null,
  seatingPreference: null,
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: null,
  guestId: null,
  userId: null,
  tableId: "table_1",
  venueId: "venue_1",
  createdAt: "2026-06-15T18:55:00.000Z",
  updatedAt: "2026-06-15T18:55:00.000Z",
};

// #4487: the `get` counterpart the public surface was missing. The booking
// widget used to read hold status through the anonymous /api/v1/holds/:id,
// which trusted the (low-entropy, guessable) hold id alone.
describe("GET /public/v1/venues/:slug/holds/:holdId", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { holdService } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
    vi.mocked(holdService.getVenueId).mockResolvedValue("venue_1");
  });

  it("returns 401 when the x-session-id header is missing (no ID-only read)", async () => {
    const response = await app.inject({ method: "GET", url: HOLD_URL });

    expect(response.statusCode).toBe(401);
    expect(holdService.getById).not.toHaveBeenCalled();
  });

  it("returns the hold to its owning session", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);

    const response = await app.inject({
      method: "GET",
      url: HOLD_URL,
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.id).toBe("hold_1");
  });

  it("returns 404 for an unknown venue slug", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/fake/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(404);
    expect(holdService.getById).not.toHaveBeenCalled();
  });

  it("returns 404 when the hold belongs to another venue (slug scoping)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.getVenueId).mockResolvedValueOnce("venue_other");

    const response = await app.inject({
      method: "GET",
      url: HOLD_URL,
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(404);
    expect(holdService.getById).not.toHaveBeenCalled();
  });

  it("returns 404 when the session does not own the hold (no ID-only read)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);

    const response = await app.inject({
      method: "GET",
      url: HOLD_URL,
      headers: { "x-session-id": "not-my-session" },
    });

    expect(response.statusCode).toBe(404);
  });
});

// #4487: the `confirm` counterpart the public surface was missing.
describe("POST /public/v1/venues/:slug/holds/:holdId/confirm", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { holdService } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
  });

  it("returns 401 when the x-session-id header is missing (no ID-only confirm)", async () => {
    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(401);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  // #13792: the venue's required contact details bind the server, not only the widget.
  it("refuses a confirm without the phone number the venue requires", async () => {
    vi.mocked(venueService.getById).mockResolvedValueOnce({
      ...mockVenue,
      settings: { requirePhone: true },
    });
    vi.mocked(confirmHold).mockClear();

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("CONTACT_REQUIRED");
    expect(response.json().detail).toBe("This venue requires a phone number to book.");
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("refuses a confirm without the email address the venue requires", async () => {
    vi.mocked(venueService.getById).mockResolvedValueOnce({
      ...mockVenue,
      settings: { requireEmail: true },
    });
    vi.mocked(confirmHold).mockClear();

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Jane Doe", guestPhone: "5551234567" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("CONTACT_REQUIRED");
    expect(response.json().detail).toBe("This venue requires an email address to book.");
    expect(confirmHold).not.toHaveBeenCalled();
  });

  // The schema only caps guestPhone's length; a malformed one must still be refused server-side,
  // not just by the booking widget's own client-side check.
  it("refuses a confirm with a malformed phone number", async () => {
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockClear();

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Jane Doe", guestEmail: "jane@example.com", guestPhone: "123" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("INVALID_GUEST_PHONE");
    expect(response.json().detail).toBe("Enter a valid phone number.");
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("confirms the hold, scoping it to the slug's venue, and returns 201", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: mockReservation,
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: {
        guestName: "Ada Lovelace",
        guestEmail: "ada@example.com",
        notes: "Window seat",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.id).toBe("res_1");
    expect(typeof response.json().manageToken).toBe("string");
    expect(confirmHold).toHaveBeenCalledWith({
      replayEarlierConfirm: true,
      holdId: "hold_1",
      sessionId: "sess_1",
      venueId: "venue_1",
      guestDetails: {
        guestName: "Ada Lovelace",
        guestEmail: "ada@example.com",
        guestPhone: undefined,
        notes: "Window seat",
      },
      actor: { type: "guest", id: null },
      originHost: null,
      locale: "en-US",
      source: "direct",
      depositRequired: false,
      voidDeposit: expect.any(Function),
    });
  });

  it("propagates explicit booking source attribution (e.g. win_back) to confirmHold (#12879)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: mockReservation,
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: {
        guestName: "Ada Lovelace",
        guestEmail: "ada@example.com",
        source: "win_back",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(confirmHold).toHaveBeenCalledWith(expect.objectContaining({ source: "win_back" }));
  });

  it("rejects privileged source values (staff, event_proposal) on public confirm with 400 (#12879)", async () => {
    for (const forbidden of ["staff", "event_proposal", "regulars_club", "waitlist_backfill"]) {
      const response = await app.inject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "sess_1" },
        payload: {
          guestName: "Ada Lovelace",
          guestEmail: "ada@example.com",
          source: forbidden,
        },
      });
      expect(response.statusCode).toBe(400);
    }
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("rejects a guestName past the public cap with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: {
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH + 1),
        guestEmail: "ada@example.com",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("accepts a guestName at the public cap", async () => {
    const guestName = "A".repeat(GUEST_NAME_MAX_LENGTH);
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: mockReservation,
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName, guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].guestDetails?.guestName).toBe(guestName);
  });

  it("rejects a guestEmail past the public cap with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH + 1) },
    });

    expect(response.statusCode).toBe(400);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("accepts a guestEmail at the public cap", async () => {
    const guestEmail = emailOfLength(GUEST_EMAIL_MAX_LENGTH);
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestEmail },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].guestDetails?.guestEmail).toBe(guestEmail);
  });

  it("rejects a guestPhone past the public cap with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: {
        guestEmail: "ada@example.com",
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH + 1),
      },
    });

    expect(response.statusCode).toBe(400);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("accepts a guestPhone at the public cap", async () => {
    const guestPhone = "1".repeat(GUEST_PHONE_MAX_LENGTH);
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestEmail: "ada@example.com", guestPhone },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].guestDetails?.guestPhone).toBe(guestPhone);
  });

  it("rejects notes past the public cap with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: {
        guestEmail: "ada@example.com",
        notes: "x".repeat(GUEST_NOTES_MAX_LENGTH + 1),
      },
    });

    expect(response.statusCode).toBe(400);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("accepts notes at the public cap", async () => {
    const notes = "x".repeat(GUEST_NOTES_MAX_LENGTH);
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestEmail: "ada@example.com", notes },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].guestDetails?.notes).toBe(notes);
  });

  it.each([
    [true, "a risky or deposit-policy booking"],
    [false, "an ordinary booking"],
  ])(
    "tells confirm depositRequired=%s for %s, decided from the submitted contact",
    async (verdict) => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });
      vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(verdict);

      const response = await app.inject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "sess_1" },
        payload: {
          guestName: "Ada Lovelace",
          guestEmail: "ada@example.com",
          guestPhone: "+15550001",
        },
      });

      expect(response.statusCode).toBe(201);
      // Payment came first (ADR-040): a confirmed booking has nothing left to pay.
      expect(response.json().depositRequired).toBe(false);
      expect(rebookRequiresDeposit).toHaveBeenCalledWith(
        "venue_1",
        { guestEmail: "ada@example.com", guestPhone: "+15550001" },
        null
      );
      expect(confirmHold).toHaveBeenCalledWith(
        expect.objectContaining({ depositRequired: verdict, voidDeposit: expect.any(Function) })
      );
    }
  );

  it("answers 402 and keeps the hold when the deposit is not authorised yet", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(true);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "payment_required" },
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(402);
    expect(response.json().detail).toContain("deposit");
  });

  it("does not confirm when the deposit check fails: a booking that owes a deposit must not slip through", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(rebookRequiresDeposit).mockRejectedValueOnce(new Error("pool exhausted"));

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(500);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it.each([
    ["fr-CA", "fr-CA"],
    ["es-MX", "es-MX"],
    ["en-GB", "en-US"],
    ["xx-not-a-locale", "en-US"],
  ])("records the widget locale %s as notice language %s", async (sent, recorded) => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com", locale: sent },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].locale).toBe(recorded);
  });

  // #7892: the booking's origin host is captured from the request so later
  // guest emails can brand by it.
  it("resolves the allowlisted Origin header into confirmHold's originHost", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: mockReservation,
    });

    await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1", origin: "https://eat-sheet.com" },
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com" },
    });

    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].originHost).toBe("eat-sheet.com");
  });

  it("links the booking to the profile its contact matches, and never says so (#14302)", async () => {
    const book = async (guestId: string | null) => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(resolveGuestLink).mockResolvedValueOnce({ ok: true, guestId });
      vi.mocked(confirmHold).mockResolvedValueOnce({
        success: true,
        reservation: { ...mockReservation, guestId } as never,
      });
      const response = await app.inject({
        method: "POST",
        url: CONFIRM_URL,
        headers: { "x-session-id": "sess_1" },
        payload: { guestName: "Ada", guestEmail: "ada@example.com", guestPhone: "+12025550123" },
      });
      const { manageToken: _token, ...body } = response.json().data;
      return { status: response.statusCode, body };
    };

    const matched = await book("guest_ada");
    expect(resolveGuestLink).toHaveBeenLastCalledWith({
      venueId: "venue_1",
      guestEmail: "ada@example.com",
      guestPhone: "+12025550123",
    });
    expect(vi.mocked(confirmHold).mock.lastCall![0].guestDetails.guestId).toBe("guest_ada");
    expect(matched).toEqual(await book(null));
    expect(matched.status).toBe(201);
  });

  // An anonymous caller must not be able to attach its reservation to an
  // arbitrary existing guest record — the staff route accepts guestId, this
  // one must drop it even if a client posts one.
  it("ignores a client-supplied guestId", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: mockReservation,
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace", guestId: "guest_someone_else" },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls[0]![0].guestDetails).not.toHaveProperty("guestId");
  });

  it("returns 404 for an unknown venue slug without touching the hold", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: "/public/v1/venues/fake/holds/hold_1/confirm",
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace" },
    });

    expect(response.statusCode).toBe(404);
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it("returns 404 when the hold is not found (or belongs to another venue)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "hold_not_found" },
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace" },
    });

    expect(response.statusCode).toBe(404);
  });

  it("returns 403 when the session does not own the hold", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "hold_session_mismatch" },
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "not-my-session" },
      payload: { guestName: "Ada Lovelace" },
    });

    expect(response.statusCode).toBe(403);
  });

  it("returns 410 for an expired hold", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "hold_expired" },
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace" },
    });

    expect(response.statusCode).toBe(410);
  });

  it("returns 422 outside-availability when a closure saved after the hold wins at confirm", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: false,
      refusal: {
        kind: "gate_rejected",
        rejection: { code: "outside-availability", reason: "closed" },
      },
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace" },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      status: 422,
      code: "outside-availability",
      reason: "closed",
      detail: "The venue is closed at this time.",
    });
  });

  // Mirrors the staff route: a manage token signed with "" can never validate
  // against a reservation stored with guestEmail: null.
  it("does not return a manage token for a phone-only booking", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: {
        ...mockReservation,
        guestEmail: null,
        guestPhone: "555-0100",
      },
    });

    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace", guestPhone: "555-0100" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().manageToken).toBeUndefined();
  });

  it("decrements the active-hold counter on confirm, unblocking a rate-limited guest", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
    vi.mocked(holdService.create).mockResolvedValue({
      success: true,
      hold: mockHold,
    });

    for (let i = 0; i < MAX_ACTIVE_HOLDS; i++) {
      const created = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds",
        payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
      });
      expect(created.statusCode).toBe(201);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
    });
    expect(blocked.statusCode).toBe(429);

    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: mockReservation,
    });
    const confirmed = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada Lovelace" },
    });
    expect(confirmed.statusCode).toBe(201);

    const afterConfirm = await app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      payload: { date: "2026-06-15", startTime: "19:00", partySize: 4 },
    });
    expect(afterConfirm.statusCode).toBe(201);
  });
});

// PR #6610 review: `publicVenueScoped` must not decide whether `before`
// answered by reading `reply.sent` — in Fastify 5 that is
// `raw.writableEnded`, which only flips once every async onSend hook has
// finished. With two of them registered, a `before` that sent 401 used to
// fall through to the handler, reaching hold reads and `confirmHold` with no
// session id (the #4487 hijack shape).
describe("public hold routes behind two async onSend hooks", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { holdService } });
    for (const name of ["x-probe-a", "x-probe-b"]) {
      app.addHook("onSend", async (_request, reply) => {
        reply.header(name, "1");
      });
    }
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
  });

  it("GET answers 401 without a session id and never reads the hold", async () => {
    const response = await app.inject({ method: "GET", url: HOLD_URL });

    expect(response.statusCode).toBe(401);
    expect(resolveVenueId).not.toHaveBeenCalled();
    expect(holdService.getById).not.toHaveBeenCalled();
  });

  it("confirm answers 401 without a session id and never confirms the hold", async () => {
    const response = await app.inject({
      method: "POST",
      url: CONFIRM_URL,
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com" },
    });

    expect(response.statusCode).toBe(401);
    expect(resolveVenueId).not.toHaveBeenCalled();
    expect(confirmHold).not.toHaveBeenCalled();
  });
});

describe("member early window on holds (#9625)", () => {
  let app: FastifyInstance;
  const memberOk = { valid: true, venueId: "venue_1", email: "ada@example.com" } as const;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { holdService } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
    vi.mocked(verifyMemberToken).mockReset();
  });

  const createHold = (headers: Record<string, string> = {}) =>
    app.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/holds",
      headers,
      payload: { date: "2026-06-15", startTime: "19:00", endTime: "21:00", partySize: 4 },
    });

  it("creates a member-window hold when the token verifies for this venue", async () => {
    vi.mocked(verifyMemberToken).mockResolvedValueOnce(memberOk);
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    const response = await createHold({ "x-member-token": "t" });

    expect(response.statusCode).toBe(201);
    expect(holdService.create).toHaveBeenCalledWith(expect.anything(), expect.any(String), {
      member: true,
    });
  });

  it.each([
    ["no token", undefined, undefined],
    ["a revoked token", "t", { valid: false, expired: false }],
    ["a token for another venue", "t", { ...memberOk, venueId: "other" }],
  ] as const)("holds in the public window with %s", async (_l, token, verdict) => {
    if (verdict) vi.mocked(verifyMemberToken).mockResolvedValueOnce(verdict);
    vi.mocked(holdService.create).mockResolvedValueOnce({ success: true, hold: mockHold });

    await createHold(token ? { "x-member-token": token } : {});

    expect(holdService.create).toHaveBeenCalledWith(expect.anything(), expect.any(String), {
      member: false,
    });
  });

  const confirm = (headers: Record<string, string> = {}) =>
    app.inject({
      method: "POST",
      url: `/public/v1/venues/the-oak-table/holds/hold_1/confirm`,
      headers: { "x-session-id": "sess_1", ...headers },
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com" },
    });

  it("passes the verified member email to confirmHold and attributes source as regulars_club even if body passes direct (#12879)", async () => {
    vi.mocked(verifyMemberToken).mockResolvedValueOnce(memberOk);
    vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });

    const response = await app.inject({
      method: "POST",
      url: `/public/v1/venues/the-oak-table/holds/hold_1/confirm`,
      headers: { "x-session-id": "sess_1", "x-member-token": "t" },
      payload: { guestName: "Ada Lovelace", guestEmail: "ada@example.com", source: "direct" },
    });

    expect(response.statusCode).toBe(201);
    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0]).toMatchObject({
      memberEmail: "ada@example.com",
      source: "regulars_club",
    });
  });

  it("passes no member email without a valid token", async () => {
    vi.mocked(confirmHold).mockResolvedValueOnce({ success: true, reservation: mockReservation });

    await confirm();

    expect(vi.mocked(confirmHold).mock.calls.at(-1)?.[0].memberEmail).toBeFalsy();
  });

  it("answers 403 when confirmHold needs a member", async () => {
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: false,
      refusal: { kind: "member_required" },
    });

    const response = await confirm();

    expect(response.statusCode).toBe(403);
    expect(response.json().title).toBe("Member Link Required");
  });
});

// ADR-040 (#10479): a guest who walks away from a hold releases what they authorised for it.
describe("DELETE /public/v1/venues/:slug/holds/:holdId releases the hold's deposit", () => {
  let app: FastifyInstance;
  const depositService = {
    getByHoldId: vi.fn(),
    getById: vi.fn(),
    refund: vi.fn(),
  };

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: {
        holdService,
        depositService: depositService as unknown as DomainServices["depositService"],
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
    vi.mocked(holdService.getVenueId).mockResolvedValue("venue_1");
    vi.mocked(holdService.peekSlot).mockResolvedValue(null);
  });

  it("voids an authorised deposit of the caller's own hold before releasing it", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    vi.mocked(holdService.release).mockResolvedValueOnce(true);
    depositService.getByHoldId.mockResolvedValueOnce({ id: "dep_1" });
    depositService.getById.mockResolvedValueOnce({
      id: "dep_1",
      status: "held",
      reservationId: null,
    });

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(depositService.refund).toHaveBeenCalledWith("dep_1", { onlyUnlinked: true });
    expect(holdService.release).toHaveBeenCalledWith("hold_1", "sess_1");
  });

  it("keeps the hold, and so the deposit's only door, when the deposit could not be released", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    depositService.getByHoldId.mockRejectedValueOnce(new Error("stripe down"));

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(holdService.release).not.toHaveBeenCalled();
  });

  it("does not fall through to release when getById returns null (expired hold kept after void failure)", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "sess_1" },
    });

    expect(response.statusCode).toBe(204);
    expect(depositService.getByHoldId).not.toHaveBeenCalled();
    expect(holdService.release).not.toHaveBeenCalled();
  });

  it("leaves another session's hold deposit alone", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(mockHold);
    vi.mocked(holdService.release).mockResolvedValueOnce(false);

    const response = await app.inject({
      method: "DELETE",
      url: "/public/v1/venues/the-oak-table/holds/hold_1",
      headers: { "x-session-id": "not-my-session" },
    });

    expect(response.statusCode).toBe(204);
    expect(depositService.getByHoldId).not.toHaveBeenCalled();
    expect(depositService.refund).not.toHaveBeenCalled();
  });
});
