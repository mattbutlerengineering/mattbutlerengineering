import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import type * as AuthFastifyModule from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { FastifyInstance } from "fastify";

// Mock the floor plan service
vi.mock("../services/floor-plan.js", () => ({
  floorPlanService: {
    list: vi.fn(),
    listForMember: vi.fn(),
    getById: vi.fn(),
    getActiveByVenueId: vi.fn(),
    create: vi.fn(),
    clone: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    setActive: vi.fn(),
    updateTablePosition: vi.fn(),
    bulkUpdateTablePositions: vi.fn(),
    assignTableToFloorPlan: vi.fn(),
    removeTableFromFloorPlan: vi.fn(),
  },
}));

vi.mock("../services/floor-plan-proposal.js", () => ({
  floorPlanProposalService: { propose: vi.fn() },
}));

// Mock the venue service (needed for app registration)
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

// Mock the table service (needed for app registration)
vi.mock("../services/table.js", () => ({
  tableService: {
    list: vi.fn(),
    getById: vi.fn(),
    listVenueIdsByIds: vi.fn(),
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
    cancel: vi.fn(),
  },
}));

// Mock the guest service (needed for app registration)
vi.mock("../services/guest.js", () => ({
  guestService: {
    list: vi.fn(),
    getById: vi.fn(),
    search: vi.fn(),
    findOrCreate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getSegments: vi.fn(),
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

// Wraps the real requireAuth so every existing test keeps its real
// behavior (including the AUTH_BYPASS_IN_TESTS / x-auth-bypass path), while
// a single test can override it with mockImplementationOnce to simulate a
// misconfigured preHandler that leaves request.user unset (#6520).
vi.mock("@mbe/auth/fastify", async () => {
  const actual = await vi.importActual<typeof AuthFastifyModule>("@mbe/auth/fastify");
  return { ...actual, requireAuth: vi.fn(actual.requireAuth) };
});

import { floorPlanService } from "../services/floor-plan.js";
import { tableService } from "../services/table.js";
import { floorPlanProposalService } from "../services/floor-plan-proposal.js";
import { jwtVerify } from "jose";
import { requireAuth } from "@mbe/auth/fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { resolveVenueId } from "../services/resolve-venue.js";

const POSITIONS_URL = "/api/v1/floor-plans/tables/positions";

const mockTable = {
  id: "table-123",
  name: "Table 1",
  tableNumber: "1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 6,
  location: "Main Floor",
  isActive: true,
  priority: 0,
  status: "AVAILABLE" as const,
  venueId: "venue-123",
  floorPlanId: "floor-plan-123",
  shapeMetadata: {
    x: 100,
    y: 200,
    width: 80,
    height: 80,
    shape: "rectangle" as const,
  },
  createdAt: "2026-01-25T00:00:00.000Z",
  updatedAt: "2026-01-25T00:00:00.000Z",
};

const mockFloorPlan = {
  id: "floor-plan-123",
  venueId: "venue-123",
  name: "Main Dining",
  isActive: true,
  layoutJson: {
    width: 1200,
    height: 800,
    gridSize: 20,
    showGrid: true,
  },
  tables: [mockTable],
  createdAt: "2026-01-25T00:00:00.000Z",
  updatedAt: "2026-01-25T00:00:00.000Z",
};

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

/** Route prefix the app registers these routes under (app.ts). */
const FLOOR_PLANS_URL = "/api/v1/floor-plans";

/**
 * `vi.clearAllMocks` keeps implementations and unconsumed
 * `mockResolvedValueOnce` queues, so a test that never reaches its mocked call
 * poisons whichever test the scheduler runs next. Drain every service mock and
 * restore the `resolveVenueId` module default before each test (#10219).
 */
function resetServiceMocks(): void {
  // The jose factory is a bare vi.fn(), so resetting loses no default.
  vi.mocked(jwtVerify).mockReset();
  vi.mocked(resolveVenueId).mockReset();
  vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  for (const fn of Object.values(floorPlanService)) vi.mocked(fn).mockReset();
  for (const fn of Object.values(tableService)) vi.mocked(fn).mockReset();
  vi.mocked(floorPlanProposalService.propose).mockReset();
}

describe("Floor Plan Routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app per file: services are module mocks cleared per test, and the
  // rate-limit bucket is rotated per test (perTestClientIp). Tests that need a
  // non-default membership lookup reassign this indirection instead of paying
  // a cold buildApp() per test (same technique as venues.test.ts/#13976;
  // x-auth-bypass requests never reach this lookup, since requireVenueAccess
  // short-circuits on "admin").
  let currentMembershipLookup: VenueMembershipLookup = () => Promise.resolve(true);
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentMembershipLookup(sub, venueId),
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    resetServiceMocks();
    nextTest();
  });

  afterEach(() => {
    vi.clearAllMocks();
    currentMembershipLookup = () => Promise.resolve(true);
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("GET /api/v1/floor-plans", () => {
    it("returns paginated list of floor plans for a platform admin", async () => {
      vi.mocked(floorPlanService.list).mockResolvedValueOnce({
        data: [mockFloorPlan],
        pagination: {
          page: 1,
          limit: 10,
          total: 1,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      });

      const response = await app.inject({
        method: "GET",
        url: FLOOR_PLANS_URL,
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].name).toBe("Main Dining");
      expect(body.pagination.total).toBe(1);
      expect(floorPlanService.listForMember).not.toHaveBeenCalled();
    });

    it("filters by venueId for a platform admin", async () => {
      vi.mocked(floorPlanService.list).mockResolvedValueOnce({
        data: [],
        pagination: {
          page: 1,
          limit: 10,
          total: 0,
          totalPages: 0,
          hasNext: false,
          hasPrev: false,
        },
      });

      await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans?venueId=venue-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(floorPlanService.list).toHaveBeenCalledWith(1, 10, "venue-123");
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "GET",
        url: FLOOR_PLANS_URL,
      });

      expect(response.statusCode).toBe(401);
      expect(floorPlanService.list).not.toHaveBeenCalled();
      expect(floorPlanService.listForMember).not.toHaveBeenCalled();
    });

    it("fails closed with 'Authentication required' if requireAuth is ever bypassed and leaves request.user unset (#6520)", async () => {
      vi.mocked(requireAuth).mockImplementationOnce(async () => {
        // No-op: simulates requireAuth being removed/misconfigured — it
        // neither sets request.user nor replies, leaving the handler's own
        // backstop as the only thing standing between this request and an
        // unauthenticated read.
      });

      const response = await app.inject({ method: "GET", url: FLOOR_PLANS_URL });

      expect(response.statusCode).toBe(401);
      const body = JSON.parse(response.body);
      expect(body.detail).toBe("Authentication required");
      expect(floorPlanService.list).not.toHaveBeenCalled();
      expect(floorPlanService.listForMember).not.toHaveBeenCalled();
    });

    it("scopes the list to a non-admin caller's own venue memberships (#4015)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.listForMember).mockResolvedValueOnce({
        data: [mockFloorPlan],
        pagination: {
          page: 1,
          limit: 10,
          total: 1,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      });

      const response = await app.inject({
        method: "GET",
        url: FLOOR_PLANS_URL,
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      // A non-admin must never receive the unscoped floor plan list.
      expect(floorPlanService.list).not.toHaveBeenCalled();
      expect(floorPlanService.listForMember).toHaveBeenCalledWith(
        "auth0|user-123",
        1,
        10,
        undefined
      );
    });

    it("passes venueId through the membership-scoped query for a non-admin caller", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.listForMember).mockResolvedValueOnce({
        data: [],
        pagination: {
          page: 1,
          limit: 10,
          total: 0,
          totalPages: 0,
          hasNext: false,
          hasPrev: false,
        },
      });

      await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans?venueId=venue-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(floorPlanService.listForMember).toHaveBeenCalledWith(
        "auth0|user-123",
        1,
        10,
        "venue-123"
      );
    });
  });

  describe("GET /api/v1/floor-plans/:id", () => {
    it("returns floor plan by ID", async () => {
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("floor-plan-123");
      expect(body.data.name).toBe("Main Dining");
      expect(body.data.tables).toHaveLength(1);
    });

    it("returns 404 when floor plan not found", async () => {
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/nonexistent",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
    });

    it("returns 401 for an anonymous caller (#4015)", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/floor-plan-123",
      });

      expect(response.statusCode).toBe(401);
      expect(floorPlanService.getById).not.toHaveBeenCalled();
    });

    it("returns 403 when the caller has no access to the venue owning the floor plan (#4015)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, sub: "auth0|outsider", permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);
      // Authorization is now resolved via `resolveVenueId` (module-mocked
      // above), not `floorPlanService.getById` — no queued value needed here.
      currentMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: { authorization: "Bearer outsider-token" },
      });

      expect(response.statusCode).toBe(403);
    });
  });

  describe("GET /api/v1/floor-plans/venue/:venueId/active", () => {
    it("returns active floor plan for venue", async () => {
      vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValueOnce(mockFloorPlan);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/venue/venue-123/active",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.isActive).toBe(true);
    });

    it("returns 404 when no active floor plan", async () => {
      vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/venue/venue-123/active",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 401 for an anonymous caller (#4015)", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/venue/venue-123/active",
      });

      expect(response.statusCode).toBe(401);
      expect(floorPlanService.getActiveByVenueId).not.toHaveBeenCalled();
    });

    it("returns 403 when the caller has no access to the venue (#4015)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, sub: "auth0|outsider", permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);
      currentMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/floor-plans/venue/venue-123/active",
        headers: { authorization: "Bearer outsider-token" },
      });

      expect(response.statusCode).toBe(403);
      expect(floorPlanService.getActiveByVenueId).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/v1/floor-plans", () => {
    it("creates a new floor plan with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.create).mockResolvedValueOnce(mockFloorPlan);

      const response = await app.inject({
        method: "POST",
        url: FLOOR_PLANS_URL,
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          venueId: "venue-123",
          name: "Main Dining",
          layoutJson: {
            width: 1200,
            height: 800,
          },
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("Main Dining");
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "POST",
        url: FLOOR_PLANS_URL,
        payload: {
          venueId: "venue-123",
          name: "Main Dining",
          layoutJson: {
            width: 1200,
            height: 800,
          },
        },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("PATCH /api/v1/floor-plans/:id", () => {
    it("updates floor plan with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const updatedFloorPlan = { ...mockFloorPlan, name: "Updated Dining" };
      vi.mocked(floorPlanService.update).mockResolvedValueOnce(updatedFloorPlan);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          name: "Updated Dining",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("Updated Dining");
    });

    it("rejects an unknown floorMaterial in layoutJson with a 400 problem", async () => {
      const response = await app.inject({
        method: "PATCH",
        url: `${FLOOR_PLANS_URL}/floor-plan-123`,
        headers: { "x-auth-bypass": "true" },
        payload: { layoutJson: { width: 1200, height: 800, floorMaterial: "Hardwood" } },
      });

      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 400,
        title: "Bad Request",
        detail: expect.stringContaining("floorMaterial"),
      });
      expect(floorPlanService.update).not.toHaveBeenCalled();
    });

    it("rejects an unknown floorMaterial on create with a 400", async () => {
      const response = await app.inject({
        method: "POST",
        url: FLOOR_PLANS_URL,
        headers: { "x-auth-bypass": "true" },
        payload: {
          venueId: "venue-123",
          name: "Main Dining",
          layoutJson: { floorMaterial: "lava" },
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it.each(["marble", null])("accepts floorMaterial %s and keeps other layout keys", async (m) => {
      vi.mocked(floorPlanService.update).mockResolvedValueOnce(mockFloorPlan);

      const response = await app.inject({
        method: "PATCH",
        url: `${FLOOR_PLANS_URL}/floor-plan-123`,
        headers: { "x-auth-bypass": "true" },
        payload: { layoutJson: { width: 1200, height: 800, floorMaterial: m, extra: 1 } },
      });

      expect(response.statusCode).toBe(200);
      expect(vi.mocked(floorPlanService.update).mock.calls.at(-1)?.[1]).toMatchObject({
        layoutJson: { extra: 1, floorMaterial: m },
      });
    });

    it("returns 404 when updating nonexistent floor plan", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.update).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/floor-plans/nonexistent",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          name: "New Name",
        },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("POST /api/v1/floor-plans/:id/activate", () => {
    it("activates floor plan with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(floorPlanService.setActive).mockResolvedValueOnce(mockFloorPlan);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/floor-plan-123/activate",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          venueId: "venue-123",
        },
      });

      expect(response.statusCode).toBe(200);
      expect(floorPlanService.setActive).toHaveBeenCalledWith("floor-plan-123", "venue-123");
    });

    it("returns 404 when activating nonexistent floor plan", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/nonexistent/activate",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          venueId: "venue-123",
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 409 when upcoming bookings sit on tables missing from the target plan (#15646)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(floorPlanService.setActive).mockRejectedValueOnce(
        Object.assign(
          new Error(
            "Cannot activate this floor plan: upcoming bookings or holds sit on tables with no matching table number in the new plan (1)."
          ),
          { code: "FLOOR_PLAN_ACTIVATION_CONFLICT" }
        )
      );

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/floor-plan-123/activate",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          venueId: "venue-123",
        },
      });

      expect(response.statusCode).toBe(409);
      expect(JSON.parse(response.body).detail).toContain("matching table number");
    });
  });

  describe("POST /api/v1/floor-plans/:id/proposal", () => {
    const row = { op: "remove", tableId: "table-123", baseUpdatedAt: "2026-01-25T00:00:00.000Z" };
    const blocked = [
      {
        tableId: "table-123",
        tableName: "T7",
        reason: "has_upcoming" as const,
        bookings: [
          {
            reservationId: "r1",
            guestName: "Ana Ruiz",
            date: "2099-01-01",
            startTime: "2099-01-01T19:00:00.000Z",
            partySize: 4,
          },
        ],
      },
    ];
    const post = (payload: unknown) =>
      app.inject({
        method: "POST",
        url: `${FLOOR_PLANS_URL}/floor-plan-123/proposal`,
        headers: { "x-auth-bypass": "true" },
        payload: payload as object,
      });

    it("answers a dry run with the blocked list", async () => {
      vi.mocked(floorPlanProposalService.propose).mockResolvedValueOnce({
        kind: "ok",
        applied: [],
        blocked,
      });

      const response = await post({ rows: [row], dryRun: true });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ applied: [], blocked });
      expect(floorPlanProposalService.propose).toHaveBeenCalledWith("floor-plan-123", [row], {
        dryRun: true,
      });
    });

    it("applies unless asked for a dry run", async () => {
      vi.mocked(floorPlanProposalService.propose).mockResolvedValueOnce({
        kind: "ok",
        applied: [mockTable],
        blocked: [],
      });

      const response = await post({ rows: [row] });

      expect(response.statusCode).toBe(200);
      expect(response.json().applied).toEqual([expect.objectContaining({ id: "table-123" })]);
      expect(floorPlanProposalService.propose).toHaveBeenCalledWith("floor-plan-123", [row], {
        dryRun: false,
      });
    });

    it("answers 409 blocked with the bookings", async () => {
      vi.mocked(floorPlanProposalService.propose).mockResolvedValueOnce({
        kind: "blocked",
        blocked,
      });

      const response = await post({ rows: [row] });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: "blocked", status: 409, blocked });
      expect(response.json().detail).toMatch(/move or cancel/i);
    });

    it("answers 409 stale with the changed tables", async () => {
      vi.mocked(floorPlanProposalService.propose).mockResolvedValueOnce({
        kind: "stale",
        tableIds: ["table-123"],
      });

      const response = await post({ rows: [row] });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: "stale", staleTableIds: ["table-123"] });
    });

    it("answers 400 with the service's words for a row it cannot write", async () => {
      vi.mocked(floorPlanProposalService.propose).mockResolvedValueOnce({
        kind: "invalid",
        detail: "A table called T7 already exists",
      });

      const response = await post({ rows: [row] });

      expect(response.statusCode).toBe(400);
      expect(response.json().detail).toBe("A table called T7 already exists");
    });

    it("answers 404 for a plan that is gone", async () => {
      vi.mocked(floorPlanProposalService.propose).mockResolvedValueOnce({ kind: "not_found" });

      const response = await post({ rows: [row] });

      expect(response.statusCode).toBe(404);
    });

    it.each([
      ["a bad row", { rows: [{ op: "remove", tableId: "table-123" }] }],
      ["no rows", {}],
      ["more than 60 rows", { rows: Array.from({ length: 61 }, () => row) }],
    ])("answers 400 for %s without asking the service", async (_label, payload) => {
      const response = await post(payload);

      expect(response.statusCode).toBe(400);
      expect(floorPlanProposalService.propose).not.toHaveBeenCalled();
    });

    it("refuses a caller who is not a member of the plan's venue", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      currentMembershipLookup = vi.fn().mockResolvedValue(null);

      const response = await app.inject({
        method: "POST",
        url: `${FLOOR_PLANS_URL}/floor-plan-123/proposal`,
        headers: { authorization: "Bearer outsider-token" },
        payload: { rows: [row] },
      });

      expect(response.statusCode).toBe(403);
      expect(floorPlanProposalService.propose).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /api/v1/floor-plans/:id", () => {
    it("deletes floor plan and returns 204 with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("deleted");

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: {
          "x-auth-bypass": "true",
        },
      });

      expect(response.statusCode).toBe(204);
      // History's "by" on the closures the delete keeps blocking.
      expect(floorPlanService.delete).toHaveBeenCalledWith("floor-plan-123", {
        actorId: expect.any(String),
        actorName: expect.toBeOneOf([null, expect.any(String)]),
      });
    });

    it("returns 404 when deleting nonexistent floor plan", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("not_found");

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plans/nonexistent",
        headers: {
          "x-auth-bypass": "true",
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 204 when a plan with booking history is archived", async () => {
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("archived");

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(204);
    });

    it("refuses the active plan with a friendly 409", async () => {
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("active");

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual(
        expect.objectContaining({
          status: 409,
          detail: "Activate another floor plan before deleting this one",
          code: "floor-plan-active",
        })
      );
      expect(response.json()).not.toHaveProperty("prismaMeta");
    });

    it("refuses a plan with upcoming bookings with a friendly 409", async () => {
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("has_upcoming");

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().code).toBe("floor-plan-has-upcoming");
      expect(response.json().detail).toBe(
        "Move or cancel the upcoming reservations on this floor plan's tables before deleting it"
      );
    });

    it("answers a booking that lands mid-delete with a friendly 409", async () => {
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("in_use");

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plans/floor-plan-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().code).toBe("floor-plan-just-booked");
      expect(response.json().detail).toBe(
        "A table on this floor plan was just booked. Try deleting it again."
      );
      expect(response.json()).not.toHaveProperty("prismaMeta");
    });
  });

  describe("POST /api/v1/floor-plans/tables/positions", () => {
    it("bulk updates table positions with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: mockTable.id, venueId: mockTable.venueId },
      ]);
      vi.mocked(floorPlanService.bulkUpdateTablePositions).mockResolvedValueOnce([mockTable]);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/positions",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          floorPlanId: "floor-plan-123",
          positions: [
            {
              tableId: "table-123",
              shapeMetadata: {
                x: 150,
                y: 250,
                width: 80,
                height: 80,
                shape: "rectangle",
              },
            },
          ],
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
    });

    it("returns 404 when a tableId in the batch is unknown/deleted", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([]);
      vi.mocked(floorPlanService.bulkUpdateTablePositions).mockRejectedValueOnce(
        Object.assign(new Error("One or more tables not found"), { code: "P2025" })
      );

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/positions",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          floorPlanId: "floor-plan-123",
          positions: [
            {
              tableId: "missing-table",
              shapeMetadata: {
                x: 150,
                y: 250,
                width: 80,
                height: 80,
                shape: "rectangle",
              },
            },
          ],
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("pre-checks N positions with ONE batched lookup, not N getById calls (#6152)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockClear();
      vi.mocked(tableService.getById).mockClear();
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: "t1", venueId: mockFloorPlan.venueId },
        { id: "t2", venueId: mockFloorPlan.venueId },
        { id: "t3", venueId: mockFloorPlan.venueId },
      ]);
      vi.mocked(floorPlanService.bulkUpdateTablePositions).mockResolvedValueOnce([mockTable]);
      const shapeMetadata = { x: 1, y: 2, width: 80, height: 80, shape: "rectangle" };

      const response = await app.inject({
        method: "POST",
        url: POSITIONS_URL,
        headers: { "x-auth-bypass": "true" },
        payload: {
          floorPlanId: "floor-plan-123",
          positions: ["t1", "t2", "t3"].map((tableId) => ({ tableId, shapeMetadata })),
        },
      });

      expect(response.statusCode).toBe(200);
      expect(tableService.listVenueIdsByIds).toHaveBeenCalledTimes(1);
      expect(tableService.listVenueIdsByIds).toHaveBeenCalledWith(["t1", "t2", "t3"]);
      expect(tableService.getById).not.toHaveBeenCalled();
    });

    it("tolerates duplicate tableIds in one request (single lookup, no cross-venue)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockClear();
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: "t1", venueId: mockFloorPlan.venueId },
      ]);
      vi.mocked(floorPlanService.bulkUpdateTablePositions).mockResolvedValueOnce([mockTable]);
      const shapeMetadata = { x: 1, y: 2, width: 80, height: 80, shape: "rectangle" };

      const response = await app.inject({
        method: "POST",
        url: POSITIONS_URL,
        headers: { "x-auth-bypass": "true" },
        payload: {
          floorPlanId: "floor-plan-123",
          positions: [
            { tableId: "t1", shapeMetadata },
            { tableId: "t1", shapeMetadata },
          ],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(tableService.listVenueIdsByIds).toHaveBeenCalledTimes(1);
    });

    it("returns 403 with the venue-mismatch detail when one of several tables is cross-venue", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: "t1", venueId: mockFloorPlan.venueId },
        { id: "t2", venueId: "venue-other" },
      ]);
      vi.mocked(floorPlanService.bulkUpdateTablePositions).mockClear();
      const shapeMetadata = { x: 1, y: 2, width: 80, height: 80, shape: "rectangle" };

      const response = await app.inject({
        method: "POST",
        url: POSITIONS_URL,
        headers: { "x-auth-bypass": "true" },
        payload: {
          floorPlanId: "floor-plan-123",
          positions: [
            { tableId: "t1", shapeMetadata },
            { tableId: "t2", shapeMetadata },
          ],
        },
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body).detail).toBe(
        "One or more tables do not belong to the floor plan's venue"
      );
      expect(floorPlanService.bulkUpdateTablePositions).not.toHaveBeenCalled();
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/positions",
        payload: {
          floorPlanId: "floor-plan-123",
          positions: [],
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 403 when a positions[].tableId belongs to a venue the caller cannot access, even when the body's floorPlanId belongs to a venue they can (#5042)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, sub: "auth0|outsider", permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);
      // The caller IS a member of "venue-own" (where the body's floor plan
      // lives) but NOT of "venue-other" (where positions[].tableId actually
      // lives). Auth is scoped to floorPlanId, so it passes — the bulk-update
      // write itself must still refuse to re-point venue-other's table.
      vi.mocked(floorPlanService.getById).mockResolvedValue({
        ...mockFloorPlan,
        id: "floor-plan-own-venue",
        venueId: "venue-own",
      });
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: "table-other-venue", venueId: "venue-other" },
      ]);
      currentMembershipLookup = vi
        .fn<VenueMembershipLookup>()
        .mockImplementation((_sub, venueId) => Promise.resolve(venueId === "venue-own"));

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/positions",
        headers: { authorization: "Bearer outsider-token" },
        payload: {
          floorPlanId: "floor-plan-own-venue",
          positions: [
            {
              tableId: "table-other-venue",
              shapeMetadata: {
                x: 150,
                y: 250,
                width: 80,
                height: 80,
                shape: "rectangle",
              },
            },
          ],
        },
      });

      expect(response.statusCode).toBe(403);
      expect(floorPlanService.bulkUpdateTablePositions).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/v1/floor-plans/tables/:tableId/assign", () => {
    it("assigns table to floor plan with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.assignTableToFloorPlan).mockResolvedValueOnce(mockTable);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/table-123/assign",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          floorPlanId: "floor-plan-123",
          shapeMetadata: {
            x: 100,
            y: 200,
            width: 80,
            height: 80,
            shape: "rectangle",
          },
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.floorPlanId).toBe("floor-plan-123");
    });

    it("returns 404 when table not found", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.assignTableToFloorPlan).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/nonexistent/assign",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          floorPlanId: "floor-plan-123",
        },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 403 when :tableId belongs to a venue the caller cannot access, even when the body's floorPlanId belongs to a venue they can (#5008)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, sub: "auth0|outsider", permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);
      // The caller IS a member of "venue-own" (where the body's floor plan
      // lives) but NOT of "venue-other" (where :tableId actually lives).
      // Authorizing on the body would incorrectly let this request through —
      // mock getById to actually return a floor plan owned by "venue-own" so
      // the OLD (vulnerable) body-based resolver would genuinely pass auth
      // here too, and only the FIXED :tableId-based resolver rejects it.
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce({
        ...mockFloorPlan,
        id: "floor-plan-own-venue",
        venueId: "venue-own",
      });
      vi.mocked(tableService.getById).mockResolvedValueOnce({
        ...mockTable,
        id: "table-other-venue",
        venueId: "venue-other",
      });
      currentMembershipLookup = vi
        .fn<VenueMembershipLookup>()
        .mockImplementation((_sub, venueId) => Promise.resolve(venueId === "venue-own"));

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/table-other-venue/assign",
        headers: { authorization: "Bearer outsider-token" },
        payload: { floorPlanId: "floor-plan-own-venue" },
      });

      expect(response.statusCode).toBe(403);
      expect(floorPlanService.assignTableToFloorPlan).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/v1/floor-plans/tables/:tableId/remove", () => {
    it("removes table from floor plan with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const removedTable = { ...mockTable, floorPlanId: null, shapeMetadata: null };
      vi.mocked(floorPlanService.removeTableFromFloorPlan).mockResolvedValueOnce(removedTable);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/table-123/remove",
        headers: {
          "x-auth-bypass": "true",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.floorPlanId).toBeNull();
    });

    it("returns 404 when table not found", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(floorPlanService.removeTableFromFloorPlan).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/floor-plans/tables/nonexistent/remove",
        headers: {
          "x-auth-bypass": "true",
        },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  // Wire-contract pins for the routes' move onto typed endpoint definitions
  // (#9657): exact bodies, so a serializer or status change cannot pass unnoticed.
  describe("wire contract", () => {
    const JSON_TYPE = "application/json; charset=utf-8";
    const ADMIN = { "x-auth-bypass": "true" };
    const PAGINATION = {
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    };
    const SHAPE = mockTable.shapeMetadata;

    const send = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
      app.inject({ method, url, headers: ADMIN, ...(payload ? { payload } : {}) });

    it("answers every success body byte for byte, null fields included", async () => {
      const nullShape = { ...mockTable, floorPlanId: null, shapeMetadata: null };
      const inactive = { ...mockFloorPlan, isActive: false };
      vi.mocked(floorPlanService.list).mockResolvedValueOnce({
        data: [mockFloorPlan],
        pagination: PAGINATION,
      });
      vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(floorPlanService.create).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(floorPlanService.clone).mockResolvedValueOnce(inactive);
      vi.mocked(floorPlanService.update).mockResolvedValueOnce(inactive);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(inactive);
      vi.mocked(floorPlanService.setActive).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: "table-123", venueId: "venue-1" },
      ]);
      vi.mocked(floorPlanService.bulkUpdateTablePositions).mockResolvedValueOnce([mockTable]);
      vi.mocked(floorPlanService.assignTableToFloorPlan).mockResolvedValueOnce(mockTable);
      vi.mocked(floorPlanService.removeTableFromFloorPlan).mockResolvedValueOnce(nullShape);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce({
        ...mockFloorPlan,
        venueId: "venue-1",
      });

      const cases = [
        [
          await send("GET", FLOOR_PLANS_URL),
          200,
          { data: [mockFloorPlan], pagination: PAGINATION },
        ],
        [
          await send("GET", `${FLOOR_PLANS_URL}/venue/venue-1/active`),
          200,
          { data: mockFloorPlan },
        ],
        [await send("GET", `${FLOOR_PLANS_URL}/floor-plan-123`), 200, { data: mockFloorPlan }],
        [
          await send("POST", FLOOR_PLANS_URL, {
            venueId: "venue-1",
            name: "Main Dining",
            layoutJson: { width: 1200, height: 800 },
          }),
          201,
          { data: mockFloorPlan },
        ],
        [await send("POST", `${FLOOR_PLANS_URL}/floor-plan-123/clone`), 201, { data: inactive }],
        [
          await send("PATCH", `${FLOOR_PLANS_URL}/floor-plan-123`, { isActive: false }),
          200,
          { data: inactive },
        ],
        [
          await send("POST", `${FLOOR_PLANS_URL}/floor-plan-123/activate`),
          200,
          { data: mockFloorPlan },
        ],
        [
          await send("POST", POSITIONS_URL, {
            floorPlanId: "floor-plan-123",
            positions: [{ tableId: "table-123", shapeMetadata: SHAPE }],
          }),
          200,
          { data: [mockTable] },
        ],
        [
          await send("POST", `${FLOOR_PLANS_URL}/tables/table-123/assign`, {
            floorPlanId: "floor-plan-123",
            shapeMetadata: SHAPE,
          }),
          200,
          { data: mockTable },
        ],
        [
          await send("POST", `${FLOOR_PLANS_URL}/tables/table-123/remove`),
          200,
          { data: nullShape },
        ],
      ] as const;

      for (const [res, status, body] of cases) {
        expect(res.statusCode).toBe(status);
        expect(res.headers["content-type"]).toBe(JSON_TYPE);
        expect(res.body).toBe(JSON.stringify(body));
      }
    });

    it("serializes nested layoutJson walls, sections and floorMaterial without dropping or coercing fields", async () => {
      const walls = [
        { id: "w1", x1: 0, y1: 0, x2: 400, y2: 0, thickness: 8, wallType: "window" as const },
        { id: "w2", x1: 400, y1: 0, x2: 400, y2: 300, thickness: 12.5 },
      ];
      const sections = [{ id: "s1", x: 10, y: 20, width: 300, height: 150 }];
      const layoutJson = { width: 1200, height: 800, walls, sections, floorMaterial: null };
      const nested = { ...mockFloorPlan, layoutJson };
      const marble = { ...nested, layoutJson: { ...layoutJson, floorMaterial: "marble" as const } };
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(nested);
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(marble);

      const nestedRes = await send("GET", `${FLOOR_PLANS_URL}/floor-plan-123`);
      const marbleRes = await send("GET", `${FLOOR_PLANS_URL}/floor-plan-123`);

      expect(nestedRes.statusCode).toBe(200);
      expect(nestedRes.body).toBe(JSON.stringify({ data: nested }));
      expect(marbleRes.statusCode).toBe(200);
      expect(marbleRes.body).toBe(JSON.stringify({ data: marble }));
    });

    it("serializes an empty layoutJson as an empty object", async () => {
      const empty = { ...mockFloorPlan, layoutJson: {} };
      // Stored JSON can be `{}` even though the typed shape requires width/height.
      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(
        empty as unknown as typeof mockFloorPlan
      );

      const res = await send("GET", `${FLOOR_PLANS_URL}/floor-plan-123`);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe(JSON.stringify({ data: empty }));
    });

    it("answers the delete 204 with an empty body", async () => {
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("deleted");
      const res = await send("DELETE", `${FLOOR_PLANS_URL}/floor-plan-123`);
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("answers the 404 problem body of each not-found route", async () => {
      vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValueOnce(null);
      vi.mocked(floorPlanService.clone).mockResolvedValueOnce(null);
      vi.mocked(floorPlanService.update).mockResolvedValueOnce(null);
      vi.mocked(floorPlanService.assignTableToFloorPlan).mockResolvedValueOnce(null);
      vi.mocked(floorPlanService.removeTableFromFloorPlan).mockResolvedValueOnce(null);
      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("not_found");

      const detail = (res: { statusCode: number; json: () => { detail: string } }) => [
        res.statusCode,
        res.json().detail,
      ];
      expect([
        detail(await send("GET", `${FLOOR_PLANS_URL}/venue/venue-1/active`)),
        detail(await send("POST", `${FLOOR_PLANS_URL}/x/clone`)),
        detail(await send("PATCH", `${FLOOR_PLANS_URL}/x`, { name: "n" })),
        detail(
          await send("POST", `${FLOOR_PLANS_URL}/tables/x/assign`, {
            floorPlanId: "floor-plan-123",
          })
        ),
        detail(await send("POST", `${FLOOR_PLANS_URL}/tables/x/remove`)),
        detail(await send("DELETE", `${FLOOR_PLANS_URL}/x`)),
      ]).toEqual([
        [404, "No active floor plan found for venue"],
        [404, "Floor plan not found"],
        [404, "Floor plan not found"],
        [404, "Table not found"],
        [404, "Table not found"],
        [404, "Floor plan not found"],
      ]);
    });

    it("answers the exact 404, 409 and 403 problem bodies", async () => {
      vi.mocked(floorPlanService.clone).mockResolvedValueOnce(null);
      expect((await send("POST", `${FLOOR_PLANS_URL}/x/clone`)).json()).toEqual({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "Floor plan not found",
      });

      vi.mocked(floorPlanService.delete).mockResolvedValueOnce("has_upcoming");
      const conflict = await send("DELETE", `${FLOOR_PLANS_URL}/floor-plan-123`);
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toEqual({
        type: "about:blank",
        title: "Conflict",
        status: 409,
        code: "floor-plan-has-upcoming",
        detail:
          "Move or cancel the upcoming reservations on this floor plan's tables before deleting it",
      });

      vi.mocked(floorPlanService.getById).mockResolvedValueOnce(mockFloorPlan);
      vi.mocked(tableService.listVenueIdsByIds).mockResolvedValueOnce([
        { id: "table-9", venueId: "other-venue" },
      ]);
      const crossVenue = await send("POST", POSITIONS_URL, {
        floorPlanId: "floor-plan-123",
        positions: [{ tableId: "table-9", shapeMetadata: SHAPE }],
      });
      expect(crossVenue.statusCode).toBe(403);
      expect(crossVenue.json()).toEqual({
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "One or more tables do not belong to the floor plan's venue",
      });
    });

    it("answers the exact 401 and 400 problem bodies", async () => {
      const unauthenticated = await app.inject({ method: "GET", url: FLOOR_PLANS_URL });
      expect(unauthenticated.statusCode).toBe(401);
      expect(unauthenticated.json()).toMatchInlineSnapshot(`
        {
          "detail": "Missing or invalid authorization header",
          "status": 401,
          "title": "Unauthorized",
          "type": "about:blank",
        }
      `);

      const badCreate = await send("POST", FLOOR_PLANS_URL, { venueId: "venue-1" });
      expect(badCreate.statusCode).toBe(400);
      expect(badCreate.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'name' must have required property 'name'",
          "details": {
            "validation": [
              {
                "instancePath": "",
                "keyword": "required",
                "message": "must have required property 'name'",
                "params": {
                  "missingProperty": "name",
                },
                "schemaPath": "#/required",
              },
            ],
          },
          "instance": "/api/v1/floor-plans",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      const badPositions = await send("POST", POSITIONS_URL, {
        floorPlanId: "floor-plan-123",
        positions: [{ tableId: "table-123", shapeMetadata: { x: 1 } }],
      });
      expect(badPositions.statusCode).toBe(400);
      expect(badPositions.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'positions/0/shapeMetadata' must have required property 'y'",
          "details": {
            "validation": [
              {
                "instancePath": "/positions/0/shapeMetadata",
                "keyword": "required",
                "message": "must have required property 'y'",
                "params": {
                  "missingProperty": "y",
                },
                "schemaPath": "#/properties/positions/items/properties/shapeMetadata/required",
              },
            ],
          },
          "instance": "/api/v1/floor-plans/tables/positions",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      const badAssign = await send("POST", `${FLOOR_PLANS_URL}/tables/t1/assign`, {});
      expect(badAssign.statusCode).toBe(400);
      expect(badAssign.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'floorPlanId' must have required property 'floorPlanId'",
          "details": {
            "validation": [
              {
                "instancePath": "",
                "keyword": "required",
                "message": "must have required property 'floorPlanId'",
                "params": {
                  "missingProperty": "floorPlanId",
                },
                "schemaPath": "#/required",
              },
            ],
          },
          "instance": "/api/v1/floor-plans/tables/t1/assign",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);
    });
  });
});

/**
 * Venue-authorization pins (docs/fixes/venue-scoped-routes, PR 3), written
 * against the pre-`venueScoped` routes so the migration has to keep every
 * status and problem `detail` byte-identical. Entity-addressed routes hide
 * existence from non-members (403 for an unknown id) and give admins the
 * honest 404.
 */
describe("Floor Plan Routes — venue authorization pins (ADR-020)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  const FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this venue",
  };
  const notFound = (detail: string) => ({
    type: "about:blank",
    title: "Not Found",
    status: 404,
    detail,
  });
  const SHAPE = { x: 1, y: 2, width: 80, height: 80, shape: "rectangle" };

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
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  function buildAs(permissions: string[], lookup: VenueMembershipLookup) {
    activeLookup = lookup;
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator", permissions },
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  const memberOf = (venue: string) =>
    vi.fn<VenueMembershipLookup>().mockImplementation(async (_sub, venueId) => venueId === venue);

  beforeEach(() => {
    activeLookup = async () => false;
    vi.mocked(jwtVerify).mockReset();
    resetServiceMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const ENTITY_ROUTES = [
    { method: "GET", path: "/fp-1", payload: undefined, kind: "floor_plan", key: "fp-1" },
    { method: "PATCH", path: "/fp-1", payload: { name: "Patio" }, kind: "floor_plan", key: "fp-1" },
    { method: "DELETE", path: "/fp-1", payload: undefined, kind: "floor_plan", key: "fp-1" },
    { method: "POST", path: "/fp-1/clone", payload: undefined, kind: "floor_plan", key: "fp-1" },
    { method: "POST", path: "/fp-1/activate", payload: undefined, kind: "floor_plan", key: "fp-1" },
    {
      method: "POST",
      path: "/tables/positions",
      payload: { floorPlanId: "fp-1", positions: [{ tableId: "t-1", shapeMetadata: SHAPE }] },
      kind: "floor_plan",
      key: "fp-1",
    },
    {
      method: "POST",
      path: "/tables/t-1/assign",
      payload: { floorPlanId: "fp-1" },
      kind: "table",
      key: "t-1",
    },
    { method: "POST", path: "/tables/t-1/remove", payload: undefined, kind: "table", key: "t-1" },
  ] as const;

  const serviceWrites = () => [
    floorPlanService.getById,
    floorPlanService.update,
    floorPlanService.delete,
    floorPlanService.clone,
    floorPlanService.setActive,
    floorPlanService.bulkUpdateTablePositions,
    floorPlanService.assignTableToFloorPlan,
    floorPlanService.removeTableFromFloorPlan,
  ];

  it.each(ENTITY_ROUTES)(
    "$method $path: 403 for a non-member of the entity's venue, service untouched",
    async ({ method, path, payload, kind, key }) => {
      const lookup = memberOf("venue-2");
      await buildAs(["staff"], lookup);

      const response = await app.inject({
        method,
        url: `${FLOOR_PLANS_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
      expect(resolveVenueId).toHaveBeenCalledWith(kind, key);
      expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-1");
      for (const fn of serviceWrites()) expect(fn).not.toHaveBeenCalled();
    }
  );

  it.each(ENTITY_ROUTES)(
    "$method $path: 403 (not 404) for a non-admin probing an unknown id",
    async ({ method, path, payload }) => {
      vi.mocked(resolveVenueId).mockResolvedValue(null);
      const lookup = memberOf("venue-1");
      await buildAs(["staff"], lookup);

      const response = await app.inject({
        method,
        url: `${FLOOR_PLANS_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
      expect(lookup).not.toHaveBeenCalled();
    }
  );

  it.each(ENTITY_ROUTES)(
    "$method $path: 404 for an admin addressing an unknown id",
    async ({ method, path, payload, kind }) => {
      vi.mocked(resolveVenueId).mockResolvedValue(null);
      await buildAs(["admin"], memberOf("none"));

      const response = await app.inject({
        method,
        url: `${FLOOR_PLANS_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(404);
      expect(JSON.parse(response.body)).toEqual(
        notFound(kind === "table" ? "Table not found" : "Floor plan not found")
      );
      for (const fn of serviceWrites()) expect(fn).not.toHaveBeenCalled();
    }
  );

  it("GET /:id: 200 for a member of the floor plan's venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(floorPlanService.getById).mockResolvedValue(mockFloorPlan);

    const response = await app.inject({
      method: "GET",
      url: `${FLOOR_PLANS_URL}/fp-1`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data.id).toBe("floor-plan-123");
  });

  it("POST /:id/activate: activates the loaded plan in its own venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(floorPlanService.getById).mockResolvedValue(mockFloorPlan);
    vi.mocked(floorPlanService.setActive).mockResolvedValue(mockFloorPlan);

    const response = await app.inject({
      method: "POST",
      url: `${FLOOR_PLANS_URL}/fp-1/activate`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(floorPlanService.setActive).toHaveBeenCalledWith("floor-plan-123", "venue-123");
  });

  it("POST /: 403 for a non-member of the body's venue, create untouched", async () => {
    const lookup = memberOf("venue-1");
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "POST",
      url: FLOOR_PLANS_URL,
      headers: { authorization: "Bearer t" },
      payload: { venueId: "venue-2", name: "Patio", layoutJson: {} },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-2");
    expect(floorPlanService.create).not.toHaveBeenCalled();
  });

  it("POST /: 201 for a member of the body's venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(floorPlanService.create).mockResolvedValue(mockFloorPlan);

    const response = await app.inject({
      method: "POST",
      url: FLOOR_PLANS_URL,
      headers: { authorization: "Bearer t" },
      payload: { venueId: "venue-1", name: "Patio", layoutJson: {} },
    });

    expect(response.statusCode).toBe(201);
  });

  it("GET /venue/:venueId/active: 403 body for a non-member, 200 for a member", async () => {
    const outsider = memberOf("venue-2");
    await buildAs(["staff"], outsider);
    const denied = await app.inject({
      method: "GET",
      url: `${FLOOR_PLANS_URL}/venue/venue-1/active`,
      headers: { authorization: "Bearer t" },
    });
    expect(denied.statusCode).toBe(403);
    expect(JSON.parse(denied.body)).toEqual(FORBIDDEN);
    expect(floorPlanService.getActiveByVenueId).not.toHaveBeenCalled();

    buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValue(mockFloorPlan);
    const allowed = await app.inject({
      method: "GET",
      url: `${FLOOR_PLANS_URL}/venue/venue-1/active`,
      headers: { authorization: "Bearer t" },
    });
    expect(allowed.statusCode).toBe(200);
    expect(floorPlanService.getActiveByVenueId).toHaveBeenCalledWith("venue-1");
  });

  it("returns 401 without auth even when body is missing", async () => {
    expect((await app.inject({ method: "POST", url: FLOOR_PLANS_URL })).statusCode).toBe(401);
    expect((await app.inject({ method: "PATCH", url: `${FLOOR_PLANS_URL}/fp-1` })).statusCode).toBe(
      401
    );
    expect(floorPlanService.create).not.toHaveBeenCalled();
    expect(floorPlanService.update).not.toHaveBeenCalled();
  });
});
