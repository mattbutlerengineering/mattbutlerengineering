import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";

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
const URL = "/api/v1/time-waitlist";

describe("Staff time-based waitlist route (ADR-042)", () => {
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
  });

  describe(`GET ${URL}`, () => {
    it("lists a venue's entries, wired without claimToken", async () => {
      vi.mocked(timeWaitlistService.listForVenue).mockResolvedValueOnce([mockEntry]);

      const res = await app.inject({
        method: "GET",
        url: `${URL}?venueId=venue-1`,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        data: [
          {
            id: "tw-1",
            venueId: "venue-1",
            serviceDate: "2026-06-15",
            requestedTime: "19:00",
            partySize: 4,
            guestName: "Alice",
            guestPhone: "+15551234567",
            status: "WAITING",
            offerExpiresAt: null,
            createdAt: "2026-06-10T12:00:00.000Z",
            updatedAt: "2026-06-10T12:00:00.000Z",
          },
        ],
      });
      expect(timeWaitlistService.listForVenue).toHaveBeenCalledWith("venue-1", {
        serviceDate: undefined,
      });
    });

    it("passes serviceDate through to the service", async () => {
      vi.mocked(timeWaitlistService.listForVenue).mockResolvedValueOnce([]);

      const res = await app.inject({
        method: "GET",
        url: `${URL}?venueId=venue-1&serviceDate=2026-06-20`,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(timeWaitlistService.listForVenue).toHaveBeenCalledWith("venue-1", {
        serviceDate: "2026-06-20",
      });
    });

    it("returns 400 when venueId is missing", async () => {
      const res = await app.inject({
        method: "GET",
        url: URL,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(400);
      expect(timeWaitlistService.listForVenue).not.toHaveBeenCalled();
    });

    it("returns 400 for a calendar-impossible serviceDate instead of reaching the service", async () => {
      const res = await app.inject({
        method: "GET",
        url: `${URL}?venueId=venue-1&serviceDate=2026-02-31`,
        headers: AUTH_HEADERS,
      });

      expect(res.statusCode).toBe(400);
      expect(timeWaitlistService.listForVenue).not.toHaveBeenCalled();
    });

    it("returns 401 when unauthenticated", async () => {
      const res = await app.inject({
        method: "GET",
        url: `${URL}?venueId=venue-1`,
      });

      expect(res.statusCode).toBe(401);
      expect(timeWaitlistService.listForVenue).not.toHaveBeenCalled();
    });
  });
});
