import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { DomainServices } from "../services/domain-services.js";
import type { FastifyInstance } from "fastify";

// Mock the guest service
// Domain services are injected via buildApp({ services }) (issue #6772), so the
// migrated routes need no vi.mock of their service modules.
const guestService = {
  list: vi.fn(),
  getById: vi.fn(),
  findByEmail: vi.fn(),
  findByPhone: vi.fn(),
  findOrCreate: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateContactGuarded: vi.fn(),
  delete: vi.fn(),
  recordVisit: vi.fn(),
  search: vi.fn(),
  getSegments: vi.fn(),
  addNote: vi.fn(),
} as unknown as DomainServices["guestService"];

const venueService = {
  list: vi.fn(),
  getById: vi.fn(),
  getBySlug: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
} as unknown as DomainServices["venueService"];

// Mock the venue service (needed for app registration)

// Mock the table service (needed for app registration)
vi.mock("../services/table.js", () => ({
  tableService: {
    list: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock the reservation service (needed for app registration)
vi.mock("../services/reservation.js", () => ({
  reservationService: {
    list: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    listByUserId: vi.fn(),
  },
}));

// Mock the floor plan service (needed for app registration)
vi.mock("../services/floor-plan.js", () => ({
  floorPlanService: {
    list: vi.fn(),
    getById: vi.fn(),
    getActiveByVenueId: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    setActive: vi.fn(),
    updateTablePosition: vi.fn(),
    bulkUpdateTablePositions: vi.fn(),
    assignTableToFloorPlan: vi.fn(),
    removeTableFromFloorPlan: vi.fn(),
  },
}));

// Mock the database (needed for health check registration)
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// ADR-026 §3.3 item 2 / #5369 PR 5: former `venueIdFromEntity`/former `loadInVenueContext`
// (used by entity-addressed preHandlers and handler bodies) now resolve venue
// ids via `resolveVenueId`, a raw `$queryRaw` call this suite's plain
// `createMockDatabaseService()` stub can't answer. Route tests exercise
// application logic, not real RLS resolution (that's
// `rls-route-sweep.integration.test.ts`), so resolve to a constant non-null
// venue id here — each test's own service-layer mock still drives the
// specific-case behavior.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

// Mock jose library for JWT verification
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { resolveVenueId } from "../services/resolve-venue.js";
import { guestsEndpoints } from "@mbe/types";

const mockGuest = {
  id: "guest-123",
  venueId: "venue-123",
  email: "john@example.com",
  phone: "+1-555-123-4567",
  name: "John Doe",
  notes: "VIP customer",
  visitCount: 5,
  noShowCount: 0,
  riskScore: "trusted" as const,
  lifetimeSpend: "500.00",
  lastVisit: "2026-01-25T19:00:00.000Z",
  tags: ["VIP", "Birthday Club"],
  communicationPreference: "both" as const,
  dietaryRestrictions: null,
  staffNotes: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-25T00:00:00.000Z",
};

const mockSegments = [
  { name: "All Guests", description: "Total guests in database", count: 100 },
  { name: "VIP", description: "Guests with 5+ visits", count: 15 },
  { name: "Recent", description: "Visited in the last 30 days", count: 40 },
  { name: "At Risk", description: "No visit in 30-90 days", count: 25 },
  { name: "Lapsed", description: "No visit in 90+ days", count: 10 },
  { name: "New", description: "Booked but never visited", count: 10 },
];

const mockJWTPayload = {
  sub: "auth0|user-123",
  iss: "https://test.auth0.com/",
  aud: "https://api.example.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  iat: Math.floor(Date.now() / 1000),
  email: "test@example.com",
  email_verified: true,
  name: "Test User",
  picture: "https://example.com/pic.jpg",
};

describe("Guest Routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app per describe: both services are injected mocks cleared per test,
  // and the global rate-limit bucket is rotated per test (perTestClientIp).
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { guestService, venueService } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("GET /v1/guests", () => {
    it("returns paginated list of guests", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.list).mockResolvedValueOnce({
        data: [mockGuest],
        pagination: {
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests?venueId=venue-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].name).toBe("John Doe");
    });

    it("returns 400 without venueId", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests?venueId=venue-123",
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("GET /v1/guests/search", () => {
    it("searches guests by query", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.search).mockResolvedValueOnce({
        data: [mockGuest],
        pagination: {
          page: 1,
          limit: 50,
          total: 1,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/search?venueId=venue-123&query=john",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      expect(guestService.search).toHaveBeenCalledWith({
        venueId: "venue-123",
        query: "john",
        tags: undefined,
        hasNotVisitedInDays: undefined,
      });
    });

    it("filters by hasNotVisitedInDays", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.search).mockResolvedValueOnce({
        data: [],
        pagination: {
          page: 1,
          limit: 50,
          total: 0,
          totalPages: 0,
          hasNext: false,
          hasPrev: false,
        },
      });

      await app.inject({
        method: "GET",
        url: "/api/v1/guests/search?venueId=venue-123&hasNotVisitedInDays=30",
        headers: { "x-auth-bypass": "true" },
      });

      expect(guestService.search).toHaveBeenCalledWith({
        venueId: "venue-123",
        query: undefined,
        tags: undefined,
        hasNotVisitedInDays: 30,
      });
    });

    it("rejects a non-numeric hasNotVisitedInDays instead of silently dropping the filter", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/search?venueId=venue-123&hasNotVisitedInDays=abc",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(400);
      expect(guestService.search).not.toHaveBeenCalled();
    });

    it("rejects a negative hasNotVisitedInDays instead of filtering on a future cutoff", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/search?venueId=venue-123&hasNotVisitedInDays=-5",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(400);
      expect(guestService.search).not.toHaveBeenCalled();
    });

    it("rejects an oversized hasNotVisitedInDays instead of overflowing the cutoff date", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/search?venueId=venue-123&hasNotVisitedInDays=100020794",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(400);
      expect(guestService.search).not.toHaveBeenCalled();
    });
  });

  describe("GET /v1/guests/segments", () => {
    it("returns guest segments", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.getSegments).mockResolvedValueOnce(mockSegments);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/segments?venueId=venue-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(6);
      expect(body.data[0].name).toBe("All Guests");
      expect(body.data[1].name).toBe("VIP");
    });
  });

  describe("GET /v1/guests/:id", () => {
    it("returns guest by ID", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.getById).mockResolvedValueOnce(mockGuest);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("guest-123");
      expect(body.data.name).toBe("John Doe");
    });

    it("returns 404 when guest not found", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests/nonexistent",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("POST /v1/guests", () => {
    it("creates a new guest", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.create).mockResolvedValueOnce(mockGuest);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests",
        headers: { "x-auth-bypass": "true" },
        payload: {
          venueId: "venue-123",
          name: "John Doe",
          email: "john@example.com",
          phone: "+1-555-123-4567",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("John Doe");
    });

    it("returns 400 when the phone belongs to a guest saved in an old format (#14563)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findByPhone).mockResolvedValueOnce({ id: "guest-old" } as never);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests",
        headers: { "x-auth-bypass": "true" },
        payload: { venueId: "venue-123", name: "John Doe", phone: "+15551234567" },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body).detail).toContain("already exists");
      expect(guestService.create).not.toHaveBeenCalled();
    });

    it("returns 400 for duplicate email", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.create).mockRejectedValueOnce(
        new Error("Unique constraint violation")
      );

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests",
        headers: { "x-auth-bypass": "true" },
        payload: {
          venueId: "venue-123",
          name: "John Doe",
          email: "john@example.com",
        },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.detail).toContain("already exists");
    });

    it("returns 400 when another guest has the email in different capitals (#14998)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findByEmail).mockResolvedValueOnce(mockGuest);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests",
        headers: { "x-auth-bypass": "true" },
        payload: { venueId: "venue-123", name: "John Doe", email: "John@Example.com" },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body).detail).toContain("already exists");
      expect(guestService.create).not.toHaveBeenCalled();
    });

    it("returns 400 without email or phone", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.create).mockClear();

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests",
        headers: { "x-auth-bypass": "true" },
        payload: { venueId: "venue-123", name: "John Doe" },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body).detail).toContain("email or phone");
      expect(guestService.create).not.toHaveBeenCalled();
    });
  });

  describe("POST /v1/guests/find-or-create", () => {
    it("finds existing guest by email", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findOrCreate).mockResolvedValueOnce(mockGuest);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/find-or-create",
        headers: { "x-auth-bypass": "true" },
        payload: {
          venueId: "venue-123",
          name: "John Doe",
          email: "john@example.com",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("guest-123");
    });

    it("passes notes through to the service", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findOrCreate).mockResolvedValueOnce(mockGuest);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/find-or-create",
        headers: { "x-auth-bypass": "true" },
        payload: {
          venueId: "venue-123",
          name: "Ana",
          email: "ana@example.com",
          notes: "nut allergy",
        },
      });

      expect(response.statusCode).toBe(200);
      expect(guestService.findOrCreate).toHaveBeenCalledWith(
        "venue-123",
        expect.objectContaining({ notes: "nut allergy" })
      );
    });

    it("returns 400 without email or phone", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/find-or-create",
        headers: { "x-auth-bypass": "true" },
        payload: {
          venueId: "venue-123",
          name: "John Doe",
        },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.detail).toContain("email or phone");
    });
  });

  describe("PATCH /v1/guests/:id", () => {
    it("updates guest", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const updatedGuest = { ...mockGuest, name: "Jane Doe" };
      vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({
        kind: "ok",
        guest: updatedGuest,
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { name: "Jane Doe" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("Jane Doe");
    });

    it("says another guest has the phone or email (#14710)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.updateContactGuarded).mockRejectedValueOnce(
        new Error("Unique constraint failed")
      );
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { phone: "+15551234567" },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body).detail).toMatch(/^Another guest at this venue/);
    });

    it("refuses a phone another guest has in an old format (#14710)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findByPhone).mockResolvedValueOnce({ id: "guest-old" } as never);
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { phone: "+15551234567" },
      });

      expect(response.statusCode).toBe(400);
      expect(guestService.updateContactGuarded).not.toHaveBeenCalled();
    });

    it("lets a guest keep their own phone (#14710)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findByPhone).mockResolvedValueOnce({ id: "guest-123" } as never);
      vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({
        kind: "ok",
        guest: mockGuest,
      });
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { phone: "+15551234567" },
      });

      expect(response.statusCode).toBe(200);
    });

    it("refuses an email another guest has in different capitals (#14998)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findByEmail).mockResolvedValueOnce({
        ...mockGuest,
        id: "guest-old",
      });
      vi.mocked(guestService.getById).mockResolvedValue({
        ...mockGuest,
        email: "john@example.com",
      });
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { email: "Ana@Example.com" },
      });

      expect(response.statusCode).toBe(400);
      expect(guestService.updateContactGuarded).toHaveBeenCalledTimes(0);
    });

    it("lets a guest with a case-variant twin keep their own email (#14998)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.findByEmail).mockResolvedValueOnce({
        ...mockGuest,
        id: "guest-old",
      });
      vi.mocked(guestService.getById).mockResolvedValue({
        ...mockGuest,
        email: "john@example.com",
      });
      vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({
        kind: "ok",
        guest: mockGuest,
      });
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { email: "John@example.com" },
      });

      expect(response.statusCode).toBe(200);
      expect(guestService.updateContactGuarded).toHaveBeenCalledTimes(1);
    });

    it("returns 404 when updating nonexistent guest", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({
        kind: "ok",
        guest: null,
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/nonexistent",
        headers: { "x-auth-bypass": "true" },
        payload: { name: "Jane Doe" },
      });

      expect(response.statusCode).toBe(404);
    });

    // Unlike POST /guests and /guests/find-or-create, this route never checked
    // hasGuestContact — a PATCH clearing both fields left a guest no one could reach.
    // The check lives in `guestService.updateContactGuarded` (lock + re-read +
    // write in one transaction), not the route, so two concurrent patches
    // clearing different fields can't each pass independently (#11980 review).
    it("returns 400 and does not call update when clearing email would leave no contact", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({ kind: "no_contact" });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { email: null },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.detail).toContain("email or phone");
      expect(guestService.update).not.toHaveBeenCalled();
    });

    it("allows clearing email when the guest's phone remains on file", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({
        kind: "ok",
        guest: { ...mockGuest, email: null },
      });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
        payload: { email: null },
      });

      expect(response.statusCode).toBe(200);
      expect(guestService.updateContactGuarded).toHaveBeenCalledWith("guest-123", {
        email: null,
      });
    });
  });

  describe("DELETE /v1/guests/:id", () => {
    it("deletes guest and returns 204", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.delete).mockResolvedValueOnce(true);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/guests/guest-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(204);
      expect(guestService.delete).toHaveBeenCalledWith("guest-123");
    });

    it("returns 404 when deleting nonexistent guest", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.delete).mockResolvedValueOnce(false);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/guests/nonexistent",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("POST /v1/guests/:id/notes", () => {
    const notePayload = { text: "Prefers window seat" };

    it("appends a staff note and returns the updated guest", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const guestWithNote = {
        ...mockGuest,
        staffNotes: [
          {
            text: "Prefers window seat",
            createdBy: "auth0|user-123",
            createdAt: "2026-05-23T10:00:00.000Z",
          },
        ],
      };
      vi.mocked(guestService.addNote).mockResolvedValueOnce(guestWithNote);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/guest-123/notes",
        headers: { "x-auth-bypass": "true" },
        payload: notePayload,
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.staffNotes).toHaveLength(1);
      expect(body.data.staffNotes[0].text).toBe("Prefers window seat");
      expect(body.data.staffNotes[0].createdBy).toBe("auth0|user-123");
      expect(guestService.addNote).toHaveBeenCalledWith(
        "guest-123",
        "Prefers window seat",
        "auth0|user-123"
      );
    });

    it("returns notes in reverse chronological order", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const newerNote = {
        text: "Newer note",
        createdBy: "auth0|user-123",
        createdAt: "2026-05-23T12:00:00.000Z",
      };
      const olderNote = {
        text: "Older note",
        createdBy: "auth0|user-456",
        createdAt: "2026-05-23T10:00:00.000Z",
      };
      vi.mocked(guestService.addNote).mockResolvedValueOnce({
        ...mockGuest,
        staffNotes: [newerNote, olderNote],
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/guest-123/notes",
        headers: { "x-auth-bypass": "true" },
        payload: { text: "Newer note" },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.staffNotes[0].createdAt).toBe("2026-05-23T12:00:00.000Z");
      expect(body.data.staffNotes[1].createdAt).toBe("2026-05-23T10:00:00.000Z");
    });

    it("returns 404 when guest not found", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.addNote).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/nonexistent/notes",
        headers: { "x-auth-bypass": "true" },
        payload: notePayload,
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 400 when text is missing", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/guest-123/notes",
        headers: { "x-auth-bypass": "true" },
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/guests/guest-123/notes",
        payload: notePayload,
      });

      expect(response.statusCode).toBe(401);
    });

    it("staffNotes are NOT returned on GET /v1/guests (list) when guest has no notes", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(guestService.list).mockResolvedValueOnce({
        data: [mockGuest],
        pagination: {
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/guests?venueId=venue-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data[0].staffNotes).toEqual([]);
    });
  });
});

describe("Guest Routes — staff authorization (issue #3101)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeEach(() => {
    // Prior suites queue mockResolvedValueOnce payloads that the auth bypass
    // never consumes (jwtVerify is skipped under the bypass), so clear the
    // queue here to guarantee our real-JWT payloads are the ones returned.
    vi.mocked(jwtVerify).mockReset();
  });

  let activeLookup: VenueMembershipLookup = async () => false;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
      services: { guestService, venueService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  afterEach(() => {
    activeLookup = async () => false;
    vi.clearAllMocks();
  });

  // Builds the app WITHOUT the test auth bypass so we authenticate through a
  // real (mocked jose) JWT and can control the caller's coarse role, and with
  // an injected membership lookup so we control fine-grained venue grants.
  async function buildAppWithMembership(lookup: VenueMembershipLookup): Promise<FastifyInstance> {
    activeLookup = lookup;
    return app;
  }

  it("returns 403 when a signed-in booking-widget guest lists guests for any venue", async () => {
    // Booking-widget guest JWT: authenticated via the same pool, but carries no
    // operator permission and holds no venue membership.
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|booking-guest", permissions: [] },
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/guests?venueId=any-venue",
      headers: { authorization: "Bearer guest-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(guestService.list).not.toHaveBeenCalled();
  });

  it("returns 403 when an operator for venue-group A requests a venue in group B", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator-A", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    // Operator is a member of group-A venues only; group-B venue is denied.
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-in-group-A");
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/guests?venueId=venue-in-group-B",
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-in-group-B");
    expect(guestService.list).not.toHaveBeenCalled();
  });

  it("allows an operator who is a member of the requested venue (positive control)", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator-A", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-in-group-A");
    vi.mocked(guestService.list).mockResolvedValueOnce({
      data: [mockGuest],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/guests?venueId=venue-in-group-A",
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-in-group-A");
  });
});

/**
 * Venue-scope pins (docs/fixes/venue-scoped-routes, PR 2): exact problem bodies
 * for the entity and query shapes, written against the pre-`venueScoped`
 * routes so the migration has to keep every status and `detail` byte-identical.
 */
describe("Guest Routes — venue-scope pins", () => {
  /** The guests collection path, from the endpoint definitions the routes register. */
  const GUESTS_URL = guestsEndpoints.list.path;
  let app: FastifyInstance;
  const originalEnv = process.env;
  const FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this venue",
  };

  let activeLookup: VenueMembershipLookup = async () => false;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
      services: { guestService, venueService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  function buildAs(permissions: string[], lookup: VenueMembershipLookup) {
    activeLookup = lookup;
    vi.mocked(jwtVerify).mockReset();
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator", permissions },
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  afterEach(() => {
    activeLookup = async () => false;
    vi.clearAllMocks();
  });

  it("returns 403 to a non-member addressing a guest, scoped to the guest's venue", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "GET",
      url: `${GUESTS_URL}/guest-123`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(resolveVenueId).toHaveBeenCalledWith("guest", "guest-123");
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-1");
    expect(guestService.getById).not.toHaveBeenCalled();
  });

  it("returns 403, not 404, to a non-member probing an unknown guest", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    await buildAs(["staff"], lookup);
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "DELETE",
      url: `${GUESTS_URL}/missing`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(guestService.delete).not.toHaveBeenCalled();
  });

  it("returns 404 with today's exact detail to an admin addressing an unknown guest", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["admin"], lookup);
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "PATCH",
      url: `${GUESTS_URL}/missing`,
      headers: { authorization: "Bearer t" },
      payload: { name: "New" },
    });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Not Found",
      status: 404,
      detail: "Guest not found",
    });
    expect(guestService.updateContactGuarded).not.toHaveBeenCalled();
  });

  it("lets a member update a guest of their venue", async () => {
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-1");
    await buildAs(["staff"], lookup);
    vi.mocked(guestService.updateContactGuarded).mockResolvedValueOnce({
      kind: "ok",
      guest: mockGuest as never,
    });

    const response = await app.inject({
      method: "PATCH",
      url: `${GUESTS_URL}/guest-123`,
      headers: { authorization: "Bearer t" },
      payload: { name: "New" },
    });

    expect(response.statusCode).toBe(200);
    expect(guestService.updateContactGuarded).toHaveBeenCalledWith("guest-123", { name: "New" });
  });

  it("answers an admin who sends an empty venueId with today's exact 400 detail", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["admin"], lookup);

    const response = await app.inject({
      method: "GET",
      url: `${GUESTS_URL}/segments?venueId=`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Bad Request",
      status: 400,
      detail: "venueId is required",
    });
    expect(guestService.getSegments).not.toHaveBeenCalled();
  });

  it("returns 401 without auth even when query/body are missing", async () => {
    expect((await app.inject({ method: "GET", url: GUESTS_URL })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: GUESTS_URL })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `${GUESTS_URL}/segments` })).statusCode).toBe(
      401
    );
    expect(guestService.list).not.toHaveBeenCalled();
    expect(guestService.create).not.toHaveBeenCalled();
  });
});
