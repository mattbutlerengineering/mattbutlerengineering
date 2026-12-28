import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";

// Domain services are injected via buildApp({ services }) (issue #6771), so the
// public availability route needs no vi.mock ring of service modules to register.
const venueService = {
  getBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];
const availabilityService = {
  getDayAvailability: vi.fn(),
  getClosedDates: vi.fn(),
  getOpenHours: vi.fn(),
} as unknown as DomainServices["availabilityService"];

const reservationService = { getById: vi.fn() } as unknown as DomainServices["reservationService"];

const lostDemandService = {
  recordNoSlotSearch: vi.fn().mockResolvedValue("recorded"),
} as unknown as DomainServices["lostDemandService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
// ADR-026 §3.3 item 3 / #5369 PR 8: see public-venues.test.ts's identical
// comment for why this is mocked rather than hitting real `$queryRaw`.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));
vi.mock("../services/member-token.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  verifyMemberToken: vi.fn(),
}));
vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

import { resetRateLimitState } from "../middleware/public-rate-limit.js";
import { generateManageToken } from "../services/manage-token.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { verifyMemberToken } from "../services/member-token.js";
import { getCurrentVenueId } from "../services/venue-context-store.js";
import { prisma } from "../services/database.js";

const mockVenue = {
  id: "venue_1",
  venueGroupId: "group_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: { monday: { open: "11:00", close: "22:00" } },
  settings: { maxPartySize: 12 },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("GET /public/v1/venues/:slug/availability", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { reservationService, venueService, availabilityService, lostDemandService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  it("filters requested experiences without exposing the table or estimated spend", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    const time = "2026-06-15T19:00:00.000Z",
      end = "2026-06-15T20:00:00.000Z";
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
      slots: [{ time, available: true }],
      openings: ["show", "other"].map((id) => ({
        time,
        end,
        tableId: "t",
        table: "Window",
        buffer: 15,
        partySize: 2,
        experience: {
          id,
          name: "Show",
          from: "12:00",
          until: "14:00",
          durationMinutes: 60,
          minPartySize: 1,
          maxPartySize: 4,
          spend: 45,
        },
      })),
    });
    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=2&experienceId=show",
    });
    expect(response.json()).toEqual({
      data: [],
      offers: [{ time, available: true, experience: { id: "show", name: "Show", end } }],
    });
  });
  it("returns available time slots for a venue", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
      slots: [
        {
          time: "2026-06-15T19:00:00",
          available: true,
          tables: [{ id: "t1", name: "Table 1", capacity: 4, minCovers: 1, maxCovers: 4 }],
        },
        { time: "2026-06-15T19:15:00", available: false, tables: [] },
        {
          time: "2026-06-15T19:30:00",
          available: true,
          tables: [{ id: "t2", name: "Table 2", capacity: 6, minCovers: 2, maxCovers: 6 }],
        },
      ],
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=4",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toEqual({
      time: "2026-06-15T19:00:00",
      available: true,
      tables: [{ id: "t1", name: "Table 1", capacity: 4, minCovers: 1, maxCovers: 4 }],
    });
    expect(body).not.toHaveProperty("closure");
    expect(body).not.toHaveProperty("bookingPaused");
    expect(availabilityService.getDayAvailability).toHaveBeenCalledWith(
      "venue_1",
      "2026-06-15",
      4,
      undefined,
      expect.objectContaining({ logger: expect.anything() })
    );
  });

  it("leaves out the booking whose manage link it was given (#14304)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue as never);
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      id: "res_own",
      venueId: "venue_1",
      guestEmail: "ada@example.com",
    } as never);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({ slots: [] });

    await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=4",
      headers: {
        authorization: `Bearer ${generateManageToken("res_own", "ada@example.com")}`,
      },
    });

    expect(vi.mocked(availabilityService.getDayAvailability).mock.lastCall![4]).toMatchObject({
      excludeReservationId: "res_own",
    });
  });

  describe("member early window (#9625)", () => {
    const URL = "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=4";
    const dayOptions = () =>
      vi.mocked(availabilityService.getDayAvailability).mock.calls.at(-1)?.[4];

    beforeEach(() => {
      vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValue({ slots: [] });
      vi.mocked(verifyMemberToken).mockReset();
    });

    it("asks for the member window when the token verifies for this venue", async () => {
      vi.mocked(verifyMemberToken).mockResolvedValueOnce({
        valid: true,
        venueId: "venue_1",
        email: "ada@example.com",
      });

      const response = await app.inject({
        method: "GET",
        url: URL,
        headers: { "x-member-token": "t" },
      });

      expect(response.statusCode).toBe(200);
      expect(verifyMemberToken).toHaveBeenCalledWith("t");
      expect(dayOptions()).toMatchObject({ member: true });
    });

    it.each([
      ["no token", undefined, undefined],
      ["an invalid or revoked token", "t", { valid: false, expired: false }],
      ["an expired token", "t", { valid: false, expired: true }],
      ["a token for another venue", "t", { valid: true, venueId: "other", email: "a@b.co" }],
    ] as const)("serves the public window with %s", async (_label, token, verdict) => {
      if (verdict) vi.mocked(verifyMemberToken).mockResolvedValueOnce(verdict);

      const response = await app.inject({
        method: "GET",
        url: URL,
        headers: token ? { "x-member-token": token } : {},
      });

      expect(response.statusCode).toBe(200);
      expect(dayOptions()?.member).toBeFalsy();
    });

    it("asks for the member window on the dates listing too", async () => {
      vi.mocked(verifyMemberToken).mockResolvedValueOnce({
        valid: true,
        venueId: "venue_1",
        email: "ada@example.com",
      });
      vi.mocked(availabilityService.getClosedDates).mockResolvedValueOnce([]);

      await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/availability/dates?from=2026-06-01&to=2026-06-30",
        headers: { "x-member-token": "t" },
      });

      expect(vi.mocked(availabilityService.getClosedDates).mock.calls.at(-1)?.[4]).toMatchObject({
        member: true,
      });
    });
  });

  describe("member status (#9627)", () => {
    const URL = "/public/v1/venues/the-oak-table/member";

    beforeEach(() => {
      vi.mocked(venueService.getBySlug).mockResolvedValue({
        ...mockVenue,
        settings: { ...mockVenue.settings, maxAdvanceBooking: 30, memberLeadDays: 14 },
      });
      vi.mocked(verifyMemberToken).mockReset();
    });

    it("reports 0 days when the venue has no booking limit for the lead to extend", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce({
        ...mockVenue,
        settings: { memberLeadDays: 14 },
      });
      vi.mocked(verifyMemberToken).mockResolvedValueOnce({
        valid: true,
        venueId: "venue_1",
        email: "ada@example.com",
      });

      const response = await app.inject({
        method: "GET",
        url: URL,
        headers: { "x-member-token": "t" },
      });

      expect(response.json().data).toEqual({ member: true, leadDays: 0 });
    });

    it("reports the lead days for a token that verifies at this venue", async () => {
      vi.mocked(verifyMemberToken).mockResolvedValueOnce({
        valid: true,
        venueId: "venue_1",
        email: "ada@example.com",
      });

      const response = await app.inject({
        method: "GET",
        url: URL,
        headers: { "x-member-token": "t" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ data: { member: true, leadDays: 14 } });
    });

    it.each([
      ["no token", undefined, undefined],
      ["an invalid or revoked token", "t", { valid: false, expired: false }],
      ["an expired token", "t", { valid: false, expired: true }],
      ["a token for another venue", "t", { valid: true, venueId: "other", email: "a@b.co" }],
    ] as const)("says only member: false for %s", async (_label, token, verdict) => {
      if (verdict) vi.mocked(verifyMemberToken).mockResolvedValueOnce(verdict);

      const response = await app.inject({
        method: "GET",
        url: URL,
        headers: token ? { "x-member-token": token } : {},
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ data: { member: false, leadDays: 0 } });
    });
  });

  it("returns the closure message for a closed date", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
      slots: [],
      closure: { message: "Closed for a private event" },
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-12-24&partySize=2",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      data: [],
      closure: { message: "Closed for a private event" },
    });
  });

  it("returns the booking pause with the phone to call", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
      slots: [],
      bookingPaused: { message: "Online booking is paused right now.", phone: "(555) 123-4567" },
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=2",
    });

    expect(response.json()).toEqual({
      data: [],
      bookingPaused: { message: "Online booking is paused right now.", phone: "(555) 123-4567" },
    });
  });

  it("returns 404 for non-existent venue", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/fake/availability?date=2026-06-15&partySize=4",
    });

    expect(response.statusCode).toBe(404);
  });

  it("returns an RFC 7807 problem-details body for a 404 (ADR-008)", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/fake/availability?date=2026-06-15&partySize=4",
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

  it("returns an RFC 7807 problem-details body for a 400 (ADR-008)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=0",
    });

    const body = response.json();
    expect(body).toMatchObject({
      type: "about:blank",
      title: expect.any(String),
      status: 400,
    });
    expect(body).not.toHaveProperty("success");
  });

  it("returns 400 for an impossible calendar date instead of silently serving a rolled-over day", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-02-31&partySize=4",
    });

    expect(response.statusCode).toBe(400);
    expect(availabilityService.getDayAvailability).not.toHaveBeenCalled();
  });

  it("returns empty array when no slots available", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
      slots: [{ time: "2026-06-15T19:00:00", available: false, tables: [] }],
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=4",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toHaveLength(0);
  });

  describe("lost demand recording (#9484)", () => {
    beforeEach(() => {
      resetRateLimitState();
    });
    const slot = (time: string, available: boolean) => ({ time, available, tables: [] });
    const search = (query: string, headers: Record<string, string> = {}) =>
      app.inject({
        method: "GET",
        url: `/public/v1/venues/the-oak-table/availability?${query}`,
        headers,
      });

    it("records a search with no slot at the requested time", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-15T19:00:00", false), slot("2026-06-15T20:00:00", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=4&time=19:00", {
        "x-session-id": "sess-1",
      });

      expect(response.statusCode).toBe(200);
      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        {
          venueId: "venue_1",
          date: "2026-06-15",
          requestedMinute: 19 * 60,
          partySize: 4,
          reason: "hours",
          outcome: "complete_miss",
        },
        expect.objectContaining({ sessionId: "sess-1" }),
        expect.anything()
      );
    });

    it("records a 7 PM complete miss when only 4 PM is open and keeps 4 PM visible (#13119)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      // America/Los_Angeles (UTC-7 in June): 16:00 local is 23:00Z.
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-15T23:00:00.000Z", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=4&time=19:00&windowMinutes=30", {
        "x-session-id": "sess-complete-miss",
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual([
        { time: "2026-06-15T23:00:00.000Z", available: true, tables: [] },
      ]);
      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        {
          venueId: "venue_1",
          date: "2026-06-15",
          requestedMinute: 19 * 60,
          partySize: 4,
          reason: "hours",
          outcome: "complete_miss",
        },
        expect.objectContaining({ sessionId: "sess-complete-miss" }),
        expect.anything()
      );
    });

    it("distinguishes a 7:15 PM acceptable alternative inside the window from a complete miss (#13119)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      // America/Los_Angeles (UTC-7 in June): 19:15 local on 2026-06-15 is 02:15Z on 2026-06-16.
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-15T23:00:00.000Z", true), slot("2026-06-16T02:15:00.000Z", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=4&time=19:00&windowMinutes=30", {
        "x-session-id": "sess-alt",
      });

      expect(response.statusCode).toBe(200);
      // Both the 4 PM fallback and 7:15 PM alternative remain visible.
      expect(response.json().data).toHaveLength(2);
      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        {
          venueId: "venue_1",
          date: "2026-06-15",
          requestedMinute: 19 * 60,
          partySize: 4,
          reason: "hours",
          outcome: "alternative",
        },
        expect.objectContaining({ sessionId: "sess-alt" }),
        expect.anything()
      );
    });

    it("treats a 7:15 PM slot as a complete miss when windowMinutes is 10 (#13119)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-16T02:15:00.000Z", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=4&time=19:00&windowMinutes=10");

      expect(response.statusCode).toBe(200);
      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          requestedMinute: 19 * 60,
          outcome: "complete_miss",
        }),
        expect.anything(),
        expect.anything()
      );
    });

    it("does not record a miss when the venue-local UTC instant matches 7 PM exactly (#13119)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      // America/Los_Angeles (UTC-7 in June): 19:00 local on 2026-06-15 is 02:00Z on 2026-06-16.
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-16T02:00:00.000Z", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=4&time=19:00&windowMinutes=30");

      expect(response.statusCode).toBe(200);
      expect(lostDemandService.recordNoSlotSearch).not.toHaveBeenCalled();
    });

    it("matches an acceptable alternative across midnight in venue-local time (#13119)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      // 2026-06-16 00:15 PDT = 2026-06-16T07:15:00.000Z (30 min after 2026-06-15 23:45 PDT).
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-16T07:15:00.000Z", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=2&time=23:45&windowMinutes=30");

      expect(response.statusCode).toBe(200);
      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          date: "2026-06-15",
          requestedMinute: 23 * 60 + 45,
          outcome: "alternative",
        }),
        expect.anything(),
        expect.anything()
      );
    });

    // 2026-06-16 00:30 PDT, still the service of 2026-06-15.
    const HALF_PAST_MIDNIGHT = "2026-06-16T07:30:00.000Z";

    it("records no miss when the after-midnight time asked for is open (#14265)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot(HALF_PAST_MIDNIGHT, true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      const response = await search("date=2026-06-15&partySize=2&time=00:30");

      expect(response.statusCode).toBe(200);
      expect(lostDemandService.recordNoSlotSearch).not.toHaveBeenCalled();
    });

    it("records why an after-midnight time was refused (#14265)", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [],
        demand: { hasSeatings: true, refusals: [{ minute: 24 * 60 + 30, reason: "pacing" }] },
      } as never);
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      await search("date=2026-06-15&partySize=2&time=00:30");

      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        expect.objectContaining({ requestedMinute: 30, reason: "pacing" }),
        expect.anything(),
        expect.anything()
      );
    });

    it("rejects windowMinutes without time and invalid windowMinutes with 400 problem details (#13119)", async () => {
      vi.mocked(venueService.getBySlug)
        .mockResolvedValueOnce(mockVenue)
        .mockResolvedValueOnce(mockVenue)
        .mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockClear();

      const missingTime = await search("date=2026-06-15&partySize=4&windowMinutes=30");
      expect(missingTime.statusCode).toBe(400);
      expect(missingTime.json()).toMatchObject({ type: "about:blank", status: 400 });

      const outOfRange = await search("date=2026-06-15&partySize=4&time=19:00&windowMinutes=300");
      expect(outOfRange.statusCode).toBe(400);

      const nonNumeric = await search("date=2026-06-15&partySize=4&time=19:00&windowMinutes=abc");
      expect(nonNumeric.statusCode).toBe(400);

      expect(availabilityService.getDayAvailability).not.toHaveBeenCalled();
    });

    it("records the whole-day miss with the any-time sentinel when no time was asked", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-15T19:00:00", false)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      await search("date=2026-06-15&partySize=2");

      expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
        {
          venueId: "venue_1",
          date: "2026-06-15",
          requestedMinute: -1,
          partySize: 2,
          reason: "hours",
          outcome: "complete_miss",
        },
        expect.anything(),
        expect.anything()
      );
    });

    it("does not record a search that has a slot at the requested time", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [slot("2026-06-15T19:00:00", true)],
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      await search("date=2026-06-15&partySize=4&time=19:00");

      expect(lostDemandService.recordNoSlotSearch).not.toHaveBeenCalled();
    });

    it("does not record a closed or paused day", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [],
        closure: { message: "Closed" },
      });
      vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

      await search("date=2026-12-24&partySize=2");

      expect(lostDemandService.recordNoSlotSearch).not.toHaveBeenCalled();
    });

    it("still answers 200 when the recorder throws or rejects", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValue({ slots: [] });

      vi.mocked(lostDemandService.recordNoSlotSearch).mockImplementationOnce(() => {
        throw new Error("sync boom");
      });
      expect((await search("date=2026-06-15&partySize=2")).statusCode).toBe(200);

      vi.mocked(lostDemandService.recordNoSlotSearch).mockRejectedValueOnce(new Error("boom"));
      expect((await search("date=2026-06-15&partySize=2")).statusCode).toBe(200);
    });
  });

  describe("GET /:slug/availability/hours (#14540)", () => {
    const HOURS = "/availability/hours?from=2026-12-23&to=2026-12-24";

    beforeEach(() => {
      resetRateLimitState();
      vi.mocked(availabilityService.getOpenHours).mockReset();
    });

    it("lists the hours the venue really keeps on each date", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      const days = [
        { date: "2026-12-23", windows: [{ from: 1020, to: 1200 }] },
        { date: "2026-12-24", windows: [] },
      ];
      vi.mocked(availabilityService.getOpenHours).mockResolvedValueOnce(days);

      const response = await app.inject({
        method: "GET",
        url: `/public/v1/venues/the-oak-table${HOURS}`,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ data: days });
      expect(availabilityService.getOpenHours).toHaveBeenCalledWith(
        "venue_1",
        "2026-12-23",
        "2026-12-24",
        expect.objectContaining({ logger: expect.anything() })
      );
    });

    it("returns 404 for an unknown slug", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(null);
      const response = await app.inject({ method: "GET", url: `/public/v1/venues/fake${HOURS}` });
      expect(response.statusCode).toBe(404);
    });

    it("refuses a range that runs backwards", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      const response = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/availability/hours?from=2026-12-24&to=2026-12-23",
      });
      expect(response.statusCode).toBe(400);
      expect(availabilityService.getOpenHours).not.toHaveBeenCalled();
    });
  });

  describe("GET /:slug/availability/dates", () => {
    it("lists only the closed dates, with their messages", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      vi.mocked(availabilityService.getClosedDates).mockResolvedValueOnce([
        { date: "2026-12-24", closure: { message: "Closed for a private event" } },
      ]);

      const response = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/availability/dates?from=2026-12-23&to=2026-12-25",
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        data: [{ date: "2026-12-24", closure: { message: "Closed for a private event" } }],
      });
      expect(availabilityService.getClosedDates).toHaveBeenCalledWith(
        "venue_1",
        "2026-12-23",
        "2026-12-25",
        2,
        expect.objectContaining({ logger: expect.anything() })
      );
    });

    describe("clamps the range to the booking window (#10120)", () => {
      const windowedVenue = {
        ...mockVenue,
        settings: { maxPartySize: 12, maxAdvanceBooking: 10, memberLeadDays: 5 },
      };
      const DATES = "/public/v1/venues/the-oak-table/availability/dates";
      // Real clock (a faked one skews the shared rate-limit store): dates are venue-local offsets from today.
      // Calendar-day arithmetic, like bookingWindow: adding 24 h per day drifts a date across a DST change.
      const inDays = (n: number) => {
        const [y, m, d] = new Date()
          .toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })
          .split("-")
          .map(Number);
        return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
      };
      const lastRange = () => vi.mocked(availabilityService.getClosedDates).mock.calls.at(-1);

      beforeEach(() => {
        // The file's earlier requests sit near the public limiter's 30/min per IP.
        resetRateLimitState();
        vi.mocked(venueService.getBySlug).mockResolvedValueOnce(windowedVenue);
        vi.mocked(availabilityService.getClosedDates).mockReset();
        vi.mocked(availabilityService.getClosedDates).mockResolvedValue([]);
      });
      afterEach(() => {
        vi.mocked(availabilityService.getClosedDates).mockReset();
      });

      it("asks a guest for no date past maxAdvanceBooking", async () => {
        await app.inject({ method: "GET", url: `${DATES}?from=${inDays(0)}&to=${inDays(45)}` });

        expect(lastRange()?.slice(1, 3)).toEqual([inDays(0), inDays(10)]);
      });

      it("still covers the week the open-now chip looks ahead on a same-day window", async () => {
        vi.mocked(venueService.getBySlug).mockReset();
        vi.mocked(venueService.getBySlug).mockResolvedValueOnce({
          ...windowedVenue,
          settings: { maxPartySize: 12, maxAdvanceBooking: 0 },
        });

        await app.inject({ method: "GET", url: `${DATES}?from=${inDays(-1)}&to=${inDays(45)}` });

        expect(lastRange()?.slice(1, 3)).toEqual([inDays(-1), inDays(7)]);
      });

      it("extends a verified member's range by leadDays", async () => {
        vi.mocked(verifyMemberToken).mockResolvedValueOnce({
          valid: true,
          venueId: "venue_1",
          email: "ada@example.com",
        });

        await app.inject({
          method: "GET",
          url: `${DATES}?from=${inDays(0)}&to=${inDays(45)}`,
          headers: { "x-member-token": "t" },
        });

        expect(lastRange()?.slice(1, 3)).toEqual([inDays(0), inDays(15)]);
      });

      it.each([
        ["an invalid token", { valid: false, expired: false }],
        ["an expired token", { valid: false, expired: true }],
      ] as const)("falls back to the guest window for %s", async (_label, verdict) => {
        vi.mocked(verifyMemberToken).mockResolvedValueOnce(verdict);

        await app.inject({
          method: "GET",
          url: `${DATES}?from=${inDays(0)}&to=${inDays(45)}`,
          headers: { "x-member-token": "t" },
        });

        expect(lastRange()?.slice(1, 3)).toEqual([inDays(0), inDays(10)]);
      });

      it("leaves a range already inside the window alone", async () => {
        await app.inject({ method: "GET", url: `${DATES}?from=${inDays(2)}&to=${inDays(5)}` });

        expect(lastRange()?.slice(1, 3)).toEqual([inDays(2), inDays(5)]);
      });

      it("answers an empty list, with no listing, for a range wholly past the window", async () => {
        const response = await app.inject({
          method: "GET",
          url: `${DATES}?from=${inDays(20)}&to=${inDays(45)}`,
        });

        expect(response.json()).toEqual({ data: [] });
        expect(availabilityService.getClosedDates).not.toHaveBeenCalled();
      });
    });

    it("returns 404 for an unknown venue", async () => {
      vi.mocked(resolveVenueId).mockResolvedValueOnce(null);
      const response = await app.inject({
        method: "GET",
        url: "/public/v1/venues/fake/availability/dates?from=2026-12-23&to=2026-12-25",
      });
      expect(response.statusCode).toBe(404);
    });

    it("rejects a range that ends before it starts with a 400 problem", async () => {
      vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
      const response = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/availability/dates?from=2026-12-25&to=2026-12-23",
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ status: 400 });
    });
  });
});

describe("public availability records the limiting reason (#9621)", () => {
  it("records pacing for a refused seating, and leaves demand out of the reply", async () => {
    const app = await buildApp({
      logger: false,
      services: { venueService, availabilityService, lostDemandService },
    });
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    await app.ready();
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
      slots: [{ time: "2026-06-15T19:00:00", available: false, tables: [] }],
      demand: { hasSeatings: true, refusals: [{ minute: 19 * 60, reason: "pacing" }] },
    });
    vi.mocked(lostDemandService.recordNoSlotSearch).mockClear();

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=4&time=19:00",
    });

    expect(response.json()).not.toHaveProperty("demand");
    expect(lostDemandService.recordNoSlotSearch).toHaveBeenCalledWith(
      expect.objectContaining({ requestedMinute: 19 * 60, reason: "pacing" }),
      expect.anything(),
      expect.anything()
    );
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });
});

describe("GET /public/v1/venues/:slug/overflow-availability (#13701)", () => {
  let app: FastifyInstance;

  const overflowPrimaryVenue = {
    ...mockVenue,
    venueGroupId: "group_1",
    venueGroup: {
      id: "group_1",
      name: "Oak Group",
      slug: "oak-group",
      settings: {
        crossVenueOverflowEnabled: true,
        overflowWindowMinutes: 45,
        crossVenueRecognitionEnabled: false,
      },
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  };

  const overflowTx = {
    $executeRawUnsafe: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
  };

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { venueService, availabilityService, lostDemandService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.mocked(venueService.getBySlug).mockReset();
    vi.mocked(availabilityService.getDayAvailability).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    overflowTx.$executeRawUnsafe.mockReset().mockResolvedValue(1);
    overflowTx.$queryRaw.mockReset().mockResolvedValue([]);
    vi.spyOn(prisma, "$transaction").mockImplementation((async (
      fn: (tx: typeof overflowTx) => Promise<unknown>
    ) => fn(overflowTx)) as unknown as typeof prisma.$transaction);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns { siblings: [] } when venue has no group or overflow is disabled", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce({
      ...mockVenue,
      venueGroupId: null,
      venueGroup: undefined,
    });

    const noGroup = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=2&preferredTime=19:00",
    });
    expect(noGroup.statusCode).toBe(200);
    expect(noGroup.json()).toEqual({ siblings: [] });

    vi.mocked(venueService.getBySlug).mockResolvedValueOnce({
      ...overflowPrimaryVenue,
      venueGroup: {
        ...overflowPrimaryVenue.venueGroup,
        settings: { crossVenueOverflowEnabled: false, overflowWindowMinutes: 45 },
      },
    });

    const disabled = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=2&preferredTime=19:00",
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toEqual({ siblings: [] });
    expect(overflowTx.$queryRaw).not.toHaveBeenCalled();
    expect(availabilityService.getDayAvailability).not.toHaveBeenCalled();
  });

  it("returns public sibling name, slug, ianaTimezone, and slots with zero PII or table IDs", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(overflowPrimaryVenue);
    overflowTx.$queryRaw.mockResolvedValueOnce([
      {
        id: "venue_1",
        name: "Primary Dup",
        slug: "the-oak-table",
        iana_timezone: "America/Los_Angeles",
        host_emergency_close: false,
      },
      {
        id: "venue_closed",
        name: "Emergency Closed Sister",
        slug: "closed-sister",
        iana_timezone: "America/Los_Angeles",
        host_emergency_close: true,
      },
      {
        id: "venue_s2",
        name: "Oak Downtown",
        slug: "oak-downtown",
        iana_timezone: "America/Los_Angeles",
        host_emergency_close: false,
      },
    ]);

    const seenContexts: Array<string | null> = [];
    vi.mocked(availabilityService.getDayAvailability).mockImplementation(async (venueId) => {
      expect(venueId).toBe("venue_s2");
      seenContexts.push(getCurrentVenueId());
      return {
        slots: [
          {
            time: "2026-06-16T02:15:00.000Z", // 19:15 PDT (within ±45m)
            available: true,
            tables: [{ id: "tbl_internal_1", name: "T1", capacity: 4, minCovers: 1, maxCovers: 4 }],
          },
          {
            time: "2026-06-16T04:00:00.000Z", // 21:00 PDT (outside ±45m)
            available: true,
          },
        ],
      };
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=4&preferredTime=19:00",
    });

    expect(response.statusCode).toBe(200);
    expect(seenContexts).toEqual(["venue_s2"]);
    expect(response.json()).toEqual({
      siblings: [
        {
          name: "Oak Downtown",
          slug: "oak-downtown",
          ianaTimezone: "America/Los_Angeles",
          slots: ["2026-06-16T02:15:00.000Z"],
        },
      ],
    });
    expect(response.body).not.toContain("tbl_internal_1");
  });

  it("rejects calendar-impossible dates, invalid partySize, and invalid preferredTime with 400", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue(overflowPrimaryVenue);

    const badDate = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-02-30&partySize=2&preferredTime=19:00",
    });
    expect(badDate.statusCode).toBe(400);
    expect(badDate.json()).toMatchObject({ status: 400, title: "Invalid Date" });

    const badParty = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=0&preferredTime=19:00",
    });
    expect(badParty.statusCode).toBe(400);
    expect(badParty.json()).toMatchObject({ status: 400, title: "Invalid Party Size" });

    const badTime = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=2&preferredTime=25:00",
    });
    expect(badTime.statusCode).toBe(400);

    const missingTime = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=2",
    });
    expect(missingTime.statusCode).toBe(400);
  });

  it("returns 404 for an unknown venue slug", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/nonexistent/overflow-availability?date=2026-06-15&partySize=2&preferredTime=19:00",
    });

    expect(response.statusCode).toBe(404);
  });

  it("rate-limits excessive requests with 429 from public-rate-limit.ts", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue({
      ...mockVenue,
      venueGroupId: null,
      venueGroup: undefined,
    });

    const url =
      "/public/v1/venues/the-oak-table/overflow-availability?date=2026-06-15&partySize=2&preferredTime=19:00";

    for (let i = 0; i < 30; i += 1) {
      const ok = await app.inject({ method: "GET", url });
      expect(ok.statusCode).toBe(200);
    }

    const limited = await app.inject({ method: "GET", url });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect(limited.json()).toMatchObject({ status: 429, title: "Too Many Requests" });
  });
});
