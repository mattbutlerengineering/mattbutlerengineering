import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";
import {
  generateTimeWaitlistStatusToken,
  TIME_WAITLIST_STATUS_TOKEN_TTL_MS,
} from "../services/waitlist-status-token.js";
import {
  TimeWaitlistJoinResultSchema,
  TimeWaitlistStatusViewSchema,
  TimeWaitlistEntrySchema,
} from "@mbe/types";

const timeWaitlistService = {
  checkEligibility: vi.fn(),
  join: vi.fn(),
  processFreedTime: vi.fn(),
  onInstantFreed: vi.fn(),
  handleOfferExpiry: vi.fn(),
  expirePastDateEntries: vi.fn(),
  getById: vi.fn(),
  leave: vi.fn(),
  claimOffer: vi.fn(),
  listForVenue: vi.fn(),
} as unknown as DomainServices["timeWaitlistService"];

vi.mock("../services/waitlist-notifier.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createDefaultWaitlistNotifier: vi.fn(() => ({
      notifyAdded: vi.fn().mockResolvedValue(undefined),
      notifyPositionUpdate: vi.fn().mockResolvedValue(undefined),
      notifyTableReady: vi.fn().mockResolvedValue(undefined),
      notifyTimeWaitlistOffer: vi.fn().mockResolvedValue(undefined),
      handleExpiry: vi.fn().mockResolvedValue(undefined),
    })),
    validatePhone: vi.fn().mockReturnValue(true),
  };
});

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

import { validatePhone } from "../services/waitlist-notifier.js";
import { resolveVenueId } from "../services/resolve-venue.js";

const mockEntry = {
  id: "tw-1",
  venueId: "venue-1",
  serviceDate: "2026-06-15",
  requestedTime: "19:00",
  partySize: 4,
  guestName: "Alice",
  guestPhone: "+15551234567",
  status: "WAITING" as const,
  claimToken: null,
  offerExpiresAt: null,
  createdAt: new Date("2026-06-10T12:00:00.000Z"),
  updatedAt: new Date("2026-06-10T12:00:00.000Z"),
};

const AUTH_HEADERS = { authorization: "Bearer valid-token", "x-auth-bypass": "true" };

describe("Time-based waitlist routes (ADR-042)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { timeWaitlistService } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(validatePhone).mockReturnValue(true);
  });

  describe("GET /public/v1/venues/:slug/time-waitlist/eligibility", () => {
    it("returns eligible: true with reason code for no_table or pacing", async () => {
      vi.mocked(timeWaitlistService.checkEligibility).mockResolvedValueOnce({
        eligible: true,
        code: "no_table",
      });

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/time-waitlist/eligibility?date=2026-06-15&time=19:00&partySize=4",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { eligible: true, reason: "no_table" } });
    });

    it("returns eligible: false with reason when closed or blocked", async () => {
      vi.mocked(timeWaitlistService.checkEligibility).mockResolvedValueOnce({
        eligible: false,
        reason: "closed",
      });

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/time-waitlist/eligibility?date=2026-06-15&time=19:00&partySize=4",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { eligible: false, reason: "closed" } });
    });

    it("returns 404 for unknown slug", async () => {
      vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/unknown/time-waitlist/eligibility?date=2026-06-15&time=19:00&partySize=4",
      });

      expect(res.statusCode).toBe(404);
    });
  });

  describe("POST /public/v1/venues/:slug/time-waitlist", () => {
    const validBody = {
      serviceDate: "2026-06-15",
      requestedTime: "19:00",
      partySize: 4,
      guestName: "Alice",
      guestPhone: "+15551234567",
    };

    it("joins when eligible and returns 201 with signed statusToken and no PII", async () => {
      vi.mocked(timeWaitlistService.join).mockResolvedValueOnce({
        ok: true,
        entry: mockEntry,
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist",
        payload: validBody,
      });

      expect(res.statusCode).toBe(201);
      const body = res.json() as { data: Record<string, unknown> };
      expect(TimeWaitlistJoinResultSchema.safeParse(body.data).success).toBe(true);
      expect(res.payload).not.toContain("Alice");
      expect(res.payload).not.toContain("5551234567");
      expect(res.payload).not.toContain("tw-1");
    });

    it("passes on the form's language (#14763)", async () => {
      vi.mocked(timeWaitlistService.join).mockResolvedValueOnce({ ok: true, entry: mockEntry });

      await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist",
        payload: { ...validBody, locale: "fr-CA" },
      });

      expect(timeWaitlistService.join).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ locale: "fr-CA" })
      );
    });

    it("refuses join with 409 and code when time is available or closed/blocked", async () => {
      vi.mocked(timeWaitlistService.join).mockResolvedValueOnce({
        ok: false,
        reason: "available",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist",
        payload: validBody,
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ status: 409, code: "available" });
    });

    it("returns 400 for invalid phone number", async () => {
      vi.mocked(validatePhone).mockReturnValueOnce(false);

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist",
        payload: validBody,
      });

      expect(res.statusCode).toBe(400);
      expect(timeWaitlistService.join).not.toHaveBeenCalled();
    });

    it("returns 400 for impossible calendar date", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist",
        payload: { ...validBody, serviceDate: "2026-02-31" },
      });

      expect(res.statusCode).toBe(400);
      expect(timeWaitlistService.join).not.toHaveBeenCalled();
    });
  });

  describe("GET /public/v1/venues/:slug/time-waitlist/status", () => {
    const goodToken = () => generateTimeWaitlistStatusToken("tw-1", "venue-1");

    it("returns status view without PII for valid token", async () => {
      vi.mocked(timeWaitlistService.getById).mockResolvedValueOnce(mockEntry);

      const res = await app.inject({
        method: "GET",
        url: `/public/v1/venues/the-oak-table/time-waitlist/status?token=${encodeURIComponent(goodToken())}`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: unknown };
      expect(TimeWaitlistStatusViewSchema.safeParse(body.data).success).toBe(true);
      expect(res.payload).not.toContain("Alice");
      expect(res.payload).not.toContain("5551234567");
    });

    it("rejects bare entry id, wrong-venue token, and expired token with 404", async () => {
      const badTokens = [
        "tw-1",
        generateTimeWaitlistStatusToken("tw-1", "venue-2"),
        generateTimeWaitlistStatusToken(
          "tw-1",
          "venue-1",
          Date.now() - TIME_WAITLIST_STATUS_TOKEN_TTL_MS - 1000
        ),
      ];
      for (const token of badTokens) {
        const res = await app.inject({
          method: "GET",
          url: `/public/v1/venues/the-oak-table/time-waitlist/status?token=${encodeURIComponent(token)}`,
        });
        expect(res.statusCode).toBe(404);
      }
      expect(timeWaitlistService.getById).not.toHaveBeenCalled();
    });
  });

  describe("POST /public/v1/venues/:slug/time-waitlist/leave", () => {
    it("cancels entry for valid token", async () => {
      vi.mocked(timeWaitlistService.leave).mockResolvedValueOnce({
        ...mockEntry,
        status: "CANCELLED",
      });

      const token = generateTimeWaitlistStatusToken("tw-1", "venue-1");
      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/leave",
        payload: { token },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { status: "CANCELLED" } });
    });

    it("returns 404 for wrong-venue token", async () => {
      const token = generateTimeWaitlistStatusToken("tw-1", "venue-2");
      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/leave",
        payload: { token },
      });

      expect(res.statusCode).toBe(404);
    });
  });

  describe("POST /public/v1/venues/:slug/time-waitlist/claim", () => {
    it("creates a hold and returns 201 when claim succeeds", async () => {
      vi.mocked(timeWaitlistService.claimOffer).mockResolvedValueOnce({
        ok: true,
        sessionId: "sess-claim-1",
        hold: {
          id: "hold-1",
          venueId: "venue-1",
          tableId: "table-1",
          date: "2026-06-15",
          startTime: "2026-06-15T19:00:00.000Z",
          endTime: "2026-06-15T20:30:00.000Z",
          partySize: 4,
          sessionId: "sess-claim-1",
          expiresAt: "2026-06-10T12:10:00.000Z",
          createdAt: "2026-06-10T12:00:00.000Z",
        },
        entry: { ...mockEntry, status: "CLAIMED" },
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/claim",
        payload: { claimToken: "tok-123" },
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        data: { hold: { id: "hold-1" }, sessionId: "sess-claim-1" },
      });
    });

    it("returns 410 when offer expired and 409 when slot is no longer available", async () => {
      vi.mocked(timeWaitlistService.claimOffer).mockResolvedValueOnce({
        ok: false,
        reason: "offer_expired",
      });
      const expired = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/claim",
        payload: { claimToken: "tok-expired" },
      });
      expect(expired.statusCode).toBe(410);

      vi.mocked(timeWaitlistService.claimOffer).mockResolvedValueOnce({
        ok: false,
        reason: "no_longer_available",
        code: "blocked",
      });
      const blocked = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/claim",
        payload: { claimToken: "tok-blocked" },
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().detail).toBe("This table is no longer available to claim.");

      vi.mocked(timeWaitlistService.claimOffer).mockResolvedValueOnce({
        ok: false,
        reason: "already_claimed",
      });
      const again = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/claim",
        payload: { claimToken: "tok-again" },
      });
      expect(again.statusCode).toBe(409);
      expect(again.json()).toMatchObject({
        code: "already_claimed",
        detail: "This table is already claimed.",
      });

      vi.mocked(timeWaitlistService.claimOffer).mockResolvedValueOnce({
        ok: false,
        reason: "no_longer_available",
        code: "no_table",
        keptPlace: true,
      });
      const taken = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/time-waitlist/claim",
        payload: { claimToken: "tok-taken" },
      });
      expect(taken.statusCode).toBe(409);
      expect(taken.json().keptPlace).toBe(true);
      expect(taken.json().detail).toBe(
        "This table is no longer available. You’re still on the waitlist, and we’ll text you if one opens for this time."
      );
    });
  });

  describe("GET /api/v1/time-waitlist (staff)", () => {
    it("lists time-based waitlist entries for a venue and optional date", async () => {
      vi.mocked(timeWaitlistService.listForVenue).mockResolvedValueOnce([mockEntry]);

      const res = await app.inject({
        method: "GET",
        url: "/api/v1/time-waitlist?venueId=venue-1&serviceDate=2026-06-15",
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: unknown[] };
      expect(body.data).toHaveLength(1);
      expect(TimeWaitlistEntrySchema.safeParse(body.data[0]).success).toBe(true);
      expect(timeWaitlistService.listForVenue).toHaveBeenCalledWith("venue-1", {
        serviceDate: "2026-06-15",
      });
    });

    it("returns 400 for an impossible calendar date instead of silently listing nothing", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/time-waitlist?venueId=venue-1&serviceDate=2026-02-31",
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(400);
      expect(timeWaitlistService.listForVenue).not.toHaveBeenCalled();
    });
  });

  describe("hold release triggers time-based waitlist check (ADR-042)", () => {
    it("calls onInstantFreed with stored serviceDate when a public hold is released", async () => {
      const releasedAt = new Date("2026-06-15T19:00:00.000Z");
      const holdService = {
        peekSlot: vi.fn().mockResolvedValue({
          venueId: "venue-1",
          serviceDate: "2026-06-15",
          startTime: releasedAt,
        }),
        getVenueId: vi.fn().mockResolvedValue("venue-1"),
        // Main's release route reads the hold first; a foreign session skips the deposit void.
        getById: vi
          .fn()
          .mockResolvedValue({ id: "hold-1", venueId: "venue-1", sessionId: "other" }),
        release: vi.fn().mockResolvedValue(true),
      } as unknown as DomainServices["holdService"];

      const testApp = await buildApp({
        logger: false,
        services: { holdService, timeWaitlistService },
      });
      await testApp.ready();
      vi.mocked(timeWaitlistService.onInstantFreed).mockResolvedValueOnce({ offered: null });

      const res = await testApp.inject({
        method: "DELETE",
        url: "/public/v1/venues/the-oak-table/holds/hold-1",
        headers: { "x-session-id": "sess-1" },
      });

      expect(res.statusCode).toBe(204);
      expect(timeWaitlistService.onInstantFreed).toHaveBeenCalledWith(
        "venue-1",
        releasedAt,
        "2026-06-15"
      );
      await testApp.close();
    });
  });
});
