import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";

const venueService = {
  getBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];

const availabilityService = {
  getDayAvailability: vi.fn(),
  getClosedDates: vi.fn(),
} as unknown as DomainServices["availabilityService"];

const lostDemandService = {
  recordNoSlotSearch: vi.fn().mockResolvedValue("recorded"),
} as unknown as DomainServices["lostDemandService"];

const holdService = {
  create: vi.fn(),
  cleanupExpired: vi.fn().mockResolvedValue(0),
} as unknown as DomainServices["holdService"];

const floorPlanSectionService = {
  listPublicSelectable: vi.fn(),
  isPublicSelectableSection: vi.fn(),
} as unknown as DomainServices["floorPlanSectionService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));
vi.mock("../services/member-token.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  verifyMemberToken: vi.fn().mockResolvedValue(null),
}));
vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

import { resetRateLimitState } from "../middleware/public-rate-limit.js";
import { resolveVenueId } from "../services/resolve-venue.js";

const mockVenue = {
  id: "venue-1",
  venueGroupId: "group-1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: { monday: { open: "11:00", close: "22:00" } },
  settings: { maxPartySize: 12 },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Public section preference routes (#10485)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: {
        venueService,
        availabilityService,
        lostDemandService,
        holdService,
        floorPlanSectionService,
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_AUTHORITY;
    delete process.env.AUTH_AUDIENCE;
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    resetRateLimitState();
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
  });

  describe("GET /public/v1/venues/:slug/sections", () => {
    it("returns guest-selectable sections on the active floor plan", async () => {
      vi.mocked(floorPlanSectionService.listPublicSelectable).mockResolvedValueOnce([
        { id: "sec-patio", name: "Patio", color: "#2d8659", sortOrder: 0 },
        { id: "sec-main", name: "Main Dining", color: "#4a6fa5", sortOrder: 1 },
      ]);

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/sections",
      });

      expect(res.statusCode).toBe(200);
      expect(floorPlanSectionService.listPublicSelectable).toHaveBeenCalledWith("venue-1");
      expect(res.json()).toEqual({
        data: [
          { id: "sec-patio", name: "Patio", color: "#2d8659", sortOrder: 0 },
          { id: "sec-main", name: "Main Dining", color: "#4a6fa5", sortOrder: 1 },
        ],
      });
    });

    it("returns 404 when venue slug is unknown", async () => {
      vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/no-such-venue/sections",
      });

      expect(res.statusCode).toBe(404);
    });
  });

  describe("GET /public/v1/venues/:slug/availability with sectionId", () => {
    it("forwards valid guest-selectable sectionId to availabilityService", async () => {
      vi.mocked(floorPlanSectionService.isPublicSelectableSection).mockResolvedValueOnce(true);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValueOnce({
        slots: [{ time: "2026-06-15T18:00:00.000Z", available: true }],
      });

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=2&sectionId=sec-patio",
      });

      expect(res.statusCode).toBe(200);
      expect(floorPlanSectionService.isPublicSelectableSection).toHaveBeenCalledWith(
        "venue-1",
        "sec-patio"
      );
      expect(availabilityService.getDayAvailability).toHaveBeenCalledWith(
        "venue-1",
        "2026-06-15",
        2,
        undefined,
        expect.objectContaining({ sectionId: "sec-patio" })
      );
    });

    it("rejects a foreign-venue, inactive-plan, or non-guest-selectable section with 404", async () => {
      vi.mocked(floorPlanSectionService.isPublicSelectableSection).mockResolvedValueOnce(false);

      const res = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/availability?date=2026-06-15&partySize=2&sectionId=sec-foreign",
      });

      expect(res.statusCode).toBe(404);
      expect(availabilityService.getDayAvailability).not.toHaveBeenCalled();
    });
  });

  describe("POST /public/v1/venues/:slug/holds with sectionId", () => {
    it("forwards valid guest-selectable sectionId to holdService.create", async () => {
      vi.mocked(floorPlanSectionService.isPublicSelectableSection).mockResolvedValueOnce(true);
      vi.mocked(holdService.create).mockResolvedValueOnce({
        success: true,
        hold: {
          id: "hold-1",
          venueId: "venue-1",
          tableId: "patio-1",
          preferredSectionId: "sec-patio",
          date: "2026-06-15",
          startTime: "2026-06-15T18:00:00.000Z",
          endTime: "2026-06-15T19:15:00.000Z",
          partySize: 2,
          sessionId: "sess-1",
          expiresAt: "2026-06-15T12:10:00.000Z",
          createdAt: "2026-06-15T12:00:00.000Z",
        },
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds",
        payload: {
          date: "2026-06-15",
          startTime: "2026-06-15T18:00:00.000Z",
          partySize: 2,
          sectionId: "sec-patio",
        },
      });

      expect(res.statusCode).toBe(201);
      expect(floorPlanSectionService.isPublicSelectableSection).toHaveBeenCalledWith(
        "venue-1",
        "sec-patio"
      );
      expect(holdService.create).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", sectionId: "sec-patio" }),
        expect.any(String),
        expect.any(Object)
      );
      expect(res.json().data.preferredSectionId).toBe("sec-patio");
    });

    it("rejects foreign-venue, inactive-plan, or non-guest-selectable section with 404", async () => {
      vi.mocked(floorPlanSectionService.isPublicSelectableSection).mockResolvedValueOnce(false);

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/holds",
        payload: {
          date: "2026-06-15",
          startTime: "2026-06-15T18:00:00.000Z",
          partySize: 2,
          sectionId: "sec-inactive",
        },
      });

      expect(res.statusCode).toBe(404);
      expect(holdService.create).not.toHaveBeenCalled();
    });
  });
});
