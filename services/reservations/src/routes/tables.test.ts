import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";
import { ReservationEventEmitter } from "../services/events.js";
import { TableTransitionError, TableConcurrentUpdateError } from "../services/table.js";
import { jwtVerify } from "jose";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { resolveVenueId } from "../services/resolve-venue.js";

// Domain services are injected via buildApp({ services }) (issue #3357), so the
// tables route no longer needs a vi.mock ring of sibling service modules to
// register the app. Only the service this route actually calls is faked.
const tableService = {
  list: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateStatus: vi.fn(),
  delete: vi.fn(),
} as unknown as DomainServices["tableService"];

// #5514: PATCH /v1/tables/:id now resolves the body's floorPlanId to check it
// belongs to the table's own venue, so the floor-plan service is part of this
// route's seam too.
const floorPlanService = {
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
} as unknown as DomainServices["floorPlanService"];

// PATCH /v1/tables/:id with a `sectionId` resolves the section inside the table's venue.
const floorPlanSectionService = {
  list: vi.fn(),
} as unknown as DomainServices["floorPlanSectionService"];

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

const mockTable = {
  id: "table-123",
  name: "Table 1",
  tableNumber: "1",
  capacity: 4,
  minCovers: 1,
  maxCovers: null,
  location: "Main Floor",
  isActive: true,
  priority: 0,
  status: "AVAILABLE" as const,
  venueId: null,
  floorPlanId: null,
  shapeMetadata: null,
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
  tables: [],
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
const TABLES_URL = "/api/v1/tables";

describe("Table Routes", () => {
  let app: FastifyInstance;
  let stubEvents: ReservationEventEmitter;
  const originalEnv = process.env;

  // One app per file: services are injected mocks cleared per test, the event
  // emitter is a spy whose calls are cleared per test, and the rate-limit
  // bucket is rotated per test (perTestClientIp). The later suites that need
  // a specific membership lookup still build their own app.
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    stubEvents = new ReservationEventEmitter();
    vi.spyOn(stubEvents, "emitTableUpdated");
    app = await buildApp({
      logger: false,
      reservationEvents: stubEvents,
      services: { tableService, floorPlanService },
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    // #10219: a nested describe sets a persistent `resolveVenueId` value
    // ("venue-own"), and `clearAllMocks` keeps it, so under shuffled order the
    // table routes resolved the wrong venue and returned 404. Restore the
    // module default before every test (this runs per test, not once per file).
    vi.mocked(resolveVenueId).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("GET /v1/tables", () => {
    it("returns paginated list of tables", async () => {
      vi.mocked(tableService.list).mockResolvedValueOnce({
        data: [mockTable],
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
        url: TABLES_URL,
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].name).toBe("Table 1");
      expect(body.pagination.total).toBe(1);
    });

    it("respects page, limit, and activeOnly query params", async () => {
      vi.mocked(tableService.list).mockResolvedValueOnce({
        data: [],
        pagination: {
          page: 2,
          limit: 5,
          total: 10,
          totalPages: 2,
          hasNext: false,
          hasPrev: true,
        },
      });

      await app.inject({
        method: "GET",
        url: "/api/v1/tables?page=2&limit=5&activeOnly=true",
        headers: { "x-auth-bypass": "true" },
      });

      expect(tableService.list).toHaveBeenCalledWith(2, 5, true, undefined);
    });

    it("passes venueId through to tableService.list (#4865)", async () => {
      vi.mocked(tableService.list).mockResolvedValueOnce({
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
        url: "/api/v1/tables?venueId=venue-1",
        headers: { "x-auth-bypass": "true" },
      });

      expect(tableService.list).toHaveBeenCalledWith(1, 10, false, "venue-1");
    });
  });

  describe("GET /v1/tables/:id", () => {
    it("returns table by ID", async () => {
      vi.mocked(tableService.getById).mockResolvedValueOnce(mockTable);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/tables/table-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("table-123");
      expect(body.data.name).toBe("Table 1");
    });

    it("returns 404 when table not found", async () => {
      vi.mocked(tableService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/tables/nonexistent",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
      // Regression for #1984: 4xx body must carry a non-undefined RFC 7807 `detail`
      expect(body.detail).toBe("Table not found");
    });
  });

  describe("POST /v1/tables", () => {
    it("creates a new table with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.create).mockResolvedValueOnce(mockTable);

      const response = await app.inject({
        method: "POST",
        url: TABLES_URL,
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          name: "Table 1",
          capacity: 4,
          location: "Main Floor",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("Table 1");
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "POST",
        url: TABLES_URL,
        payload: {
          name: "Table 1",
          capacity: 4,
        },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("PATCH /v1/tables/:id", () => {
    it("updates table with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const updatedTable = { ...mockTable, name: "Updated Table" };
      vi.mocked(tableService.update).mockResolvedValueOnce(updatedTable);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/table-123",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          name: "Updated Table",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("Updated Table");
    });

    it("returns 404 when updating nonexistent table", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.update).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/nonexistent",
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

  describe("PATCH /v1/tables/:id/status", () => {
    it("updates table status with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      const occupiedTable = { ...mockTable, status: "OCCUPIED" as const };
      vi.mocked(tableService.updateStatus).mockResolvedValueOnce(occupiedTable);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/table-123/status",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          status: "OCCUPIED",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.status).toBe("OCCUPIED");
      expect(tableService.updateStatus).toHaveBeenCalledWith(
        "table-123",
        "OCCUPIED",
        expect.anything()
      );
      expect(stubEvents.emitTableUpdated).toHaveBeenCalledWith(occupiedTable);
    });

    it("returns 404 when table not found", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.updateStatus).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/nonexistent/status",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          status: "DIRTY",
        },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
    });

    it("returns 409 on invalid state transition", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.updateStatus).mockRejectedValueOnce(
        new TableTransitionError("AVAILABLE", "DIRTY", ["OCCUPIED"])
      );

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/table-123/status",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          status: "DIRTY",
        },
      });

      expect(response.statusCode).toBe(409);
    });

    it("returns 409 with an RFC 7807 body when the status compare-and-set loses a race", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.updateStatus).mockRejectedValueOnce(
        new TableConcurrentUpdateError("table-123", "OCCUPIED")
      );

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/table-123/status",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          status: "OCCUPIED",
        },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.status).toBe(409);
      expect(body.title).toBe("Conflict");
      expect(body.detail).toContain("concurrent update conflict");
    });

    it("returns 401 without auth", async () => {
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/table-123/status",
        payload: {
          status: "AVAILABLE",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 400 with invalid status", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/tables/table-123/status",
        headers: {
          "x-auth-bypass": "true",
        },
        payload: {
          status: "INVALID_STATUS",
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe("DELETE /v1/tables/:id", () => {
    it("deletes table and returns 204 with valid auth", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.delete).mockResolvedValueOnce(true);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/tables/table-123",
        headers: {
          "x-auth-bypass": "true",
        },
      });

      expect(response.statusCode).toBe(204);
      expect(tableService.delete).toHaveBeenCalledWith("table-123");
    });

    it("returns 404 when deleting nonexistent table", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: mockJWTPayload,
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(tableService.delete).mockResolvedValueOnce(false);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/tables/nonexistent",
        headers: {
          "x-auth-bypass": "true",
        },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("auth enforcement on reads (#3103)", () => {
    it("returns 401 for anonymous GET /v1/tables", async () => {
      const response = await app.inject({ method: "GET", url: TABLES_URL });

      expect(response.statusCode).toBe(401);
    });

    it("returns 401 for anonymous GET /v1/tables/:id", async () => {
      const response = await app.inject({ method: "GET", url: "/api/v1/tables/table-123" });

      expect(response.statusCode).toBe(401);
    });

    it("allows authenticated operator to GET /v1/tables", async () => {
      vi.mocked(tableService.list).mockResolvedValueOnce({
        data: [mockTable],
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
        url: TABLES_URL,
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
    });

    it("allows authenticated operator to GET /v1/tables/:id", async () => {
      vi.mocked(tableService.getById).mockResolvedValueOnce(mockTable);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/tables/table-123",
        headers: { "x-auth-bypass": "true" },
      });

      expect(response.statusCode).toBe(200);
    });
  });
});

// #4865 (Sentry HOSPITALITY-4/5): GET /v1/tables was gated on requireAdmin, so
// any venue-manager (non-admin, real venue membership) staff caller got a
// 403 — every prior test in this file authenticates through x-auth-bypass,
// which mints a hardcoded ADMIN identity, so the suite stayed green while the
// route was broken for every real operator. These tests authenticate through
// a real (mocked jose) JWT with an injected membership lookup instead — the
// same pattern used by guests.test.ts's "staff authorization" suite, as a
// separate top-level describe (its own env/app lifecycle, no interaction with
// the x-auth-bypass-based "Table Routes" suite above).
describe("Table Routes — venue-scoped staff authorization (#4865)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeEach(() => {
    // Prior suites queue mockResolvedValueOnce payloads that the auth bypass
    // never consumes (jwtVerify is skipped under the bypass), so clear the
    // queue here to guarantee our real-JWT payloads are the ones returned.
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
    process.env = originalEnv;
  });

  async function buildAppWithMembership(lookup: VenueMembershipLookup): Promise<FastifyInstance> {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    const built = await buildApp({
      logger: false,
      services: { tableService, floorPlanService },
      venueMembershipLookup: lookup,
    });
    await built.ready();
    return built;
  }

  it("returns 403 for a non-admin operator who is not a member of the requested venue", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator-A", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-in-group-A");
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/tables?venueId=venue-in-group-B",
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(403);
    expect(lookup).toHaveBeenCalledWith("auth0|operator-A", "venue-in-group-B");
    expect(tableService.list).not.toHaveBeenCalled();
  });

  it("allows a non-admin venue manager who is a member of the requested venue", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator-A", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-in-group-A");
    vi.mocked(tableService.list).mockResolvedValueOnce({
      data: [mockTable],
      pagination: {
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1,
        hasNext: false,
        hasPrev: false,
      },
    });
    app = await buildAppWithMembership(lookup);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/tables?venueId=venue-in-group-A",
      headers: { authorization: "Bearer operator-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(tableService.list).toHaveBeenCalledWith(1, 10, false, "venue-in-group-A");
  });
});

// #5514: PATCH /v1/tables/:id is authorized with requireVenueAccess scoped to
// the TABLE's own venue, so a member of that venue passes the guard — but the
// body's `floorPlanId` is a client-supplied id that the update connected with
// no venue awareness of its own, letting a member of Venue A re-point their own
// table onto Venue B's floor plan. Exactly the bug class already fixed twice in
// floor-plans.ts (#5008 /assign, #5042 /tables/positions); these tests mirror
// those, authenticating through a real (mocked jose) JWT with an injected
// membership lookup rather than the admin-minting x-auth-bypass header.
describe("Table Routes — cross-venue floor-plan reassignment (#5514)", () => {
  const TABLE_OWN_URL = "/api/v1/tables/table-own";
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeEach(() => {
    // Prior suites queue mockResolvedValueOnce payloads that the auth bypass
    // never consumes, so clear the queue to guarantee our payload is returned.
    vi.mocked(jwtVerify).mockReset();
    // This describe block authenticates as a real (non-admin) staff member of
    // "venue-own" specifically — the module-level `resolveVenueId` mock's
    // constant "venue-1" would fail `buildAppAsVenueOwnStaff`'s membership
    // lookup (which only grants "venue-own"), so scope the resolved venue to
    // what these tests actually authorize against.
    vi.mocked(resolveVenueId).mockResolvedValue("venue-own");
  });

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
    process.env = originalEnv;
  });

  /** A staff caller who is a member of "venue-own" and nothing else. */
  async function buildAppAsVenueOwnStaff(): Promise<FastifyInstance> {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|venue-own-staff", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-own");
    const built = await buildApp({
      logger: false,
      services: { tableService, floorPlanService, floorPlanSectionService },
      venueMembershipLookup: lookup,
    });
    await built.ready();
    return built;
  }

  it("returns 403 when floorPlanId belongs to a venue other than the table's", async () => {
    // The caller legitimately owns the table (venue-own), so requireVenueAccess
    // passes; only the floor plan is foreign. Without the handler check the
    // connect below would succeed and corrupt venue-other's floor plan.
    vi.mocked(tableService.getById).mockResolvedValue({
      ...mockTable,
      id: "table-own",
      venueId: "venue-own",
    });
    vi.mocked(floorPlanService.getById).mockResolvedValue({
      ...mockFloorPlan,
      id: "floor-plan-other-venue",
      venueId: "venue-other",
    });
    // The write itself is made to succeed, so an unguarded handler answers 200
    // with the table re-pointed at the foreign floor plan — the defect, not an
    // incidental 404 from an unstubbed service.
    vi.mocked(tableService.update).mockResolvedValue({
      ...mockTable,
      id: "table-own",
      venueId: "venue-own",
      floorPlanId: "floor-plan-other-venue",
    });
    app = await buildAppAsVenueOwnStaff();

    const response = await app.inject({
      method: "PATCH",
      url: TABLE_OWN_URL,
      headers: { authorization: "Bearer staff-token" },
      payload: { floorPlanId: "floor-plan-other-venue" },
    });

    expect(response.statusCode).toBe(403);
    const body = JSON.parse(response.body);
    expect(body.title).toBe("Forbidden");
    expect(tableService.update).not.toHaveBeenCalled();
  });

  it("allows a floorPlanId belonging to the table's own venue", async () => {
    vi.mocked(tableService.getById).mockResolvedValue({
      ...mockTable,
      id: "table-own",
      venueId: "venue-own",
    });
    vi.mocked(floorPlanService.getById).mockResolvedValue({
      ...mockFloorPlan,
      id: "floor-plan-own-venue",
      venueId: "venue-own",
    });
    vi.mocked(tableService.update).mockResolvedValue({
      ...mockTable,
      id: "table-own",
      venueId: "venue-own",
      floorPlanId: "floor-plan-own-venue",
    });
    app = await buildAppAsVenueOwnStaff();

    const response = await app.inject({
      method: "PATCH",
      url: TABLE_OWN_URL,
      headers: { authorization: "Bearer staff-token" },
      payload: { floorPlanId: "floor-plan-own-venue" },
    });

    expect(response.statusCode).toBe(200);
    expect(tableService.update).toHaveBeenCalledWith("table-own", {
      floorPlanId: "floor-plan-own-venue",
    });
  });

  describe("sectionId", () => {
    const SECTION = {
      id: "section-own",
      venueId: "venue-own",
      floorPlanId: "fp-1",
      name: "Bar",
      color: "#fff",
      displayOrder: 0,
      floorMaterial: null,
      createdAt: "2025-01-01T00:00:00Z",
      updatedAt: "2025-01-01T00:00:00Z",
    };

    beforeEach(() => {
      vi.mocked(tableService.getById).mockResolvedValue({
        ...mockTable,
        id: "table-own",
        venueId: "venue-own",
        floorPlanId: "fp-1",
      });
      vi.mocked(tableService.update).mockResolvedValue({
        ...mockTable,
        id: "table-own",
        venueId: "venue-own",
        sectionId: "section-own",
      });
    });

    it("returns 404 and writes nothing when the section is not on the table's floor plan", async () => {
      // The plan-scoped lookup finds nothing: another venue's section, or a section of
      // another plan in the same venue, both resolve to an empty list for this plan.
      vi.mocked(floorPlanSectionService.list).mockResolvedValue([]);
      app = await buildAppAsVenueOwnStaff();

      const response = await app.inject({
        method: "PATCH",
        url: TABLE_OWN_URL,
        headers: { authorization: "Bearer staff-token" },
        payload: { sectionId: "section-other-plan" },
      });

      expect(response.statusCode).toBe(404);
      expect(floorPlanSectionService.list).toHaveBeenCalledWith("venue-own", "fp-1");
      expect(tableService.update).not.toHaveBeenCalled();
    });

    it("assigns a section of the table's current floor plan", async () => {
      vi.mocked(floorPlanSectionService.list).mockResolvedValue([SECTION]);
      app = await buildAppAsVenueOwnStaff();

      const response = await app.inject({
        method: "PATCH",
        url: TABLE_OWN_URL,
        headers: { authorization: "Bearer staff-token" },
        payload: { sectionId: "section-own" },
      });

      expect(response.statusCode).toBe(200);
      expect(floorPlanSectionService.list).toHaveBeenCalledWith("venue-own", "fp-1");
      expect(tableService.update).toHaveBeenCalledWith("table-own", { sectionId: "section-own" });
    });

    it("checks the section against the body's floorPlanId when both are sent", async () => {
      vi.mocked(floorPlanService.getById).mockResolvedValue({
        ...mockFloorPlan,
        id: "fp-2",
        venueId: "venue-own",
      });
      vi.mocked(floorPlanSectionService.list).mockImplementation(async (_venueId, planId) =>
        planId === "fp-2" ? [{ ...SECTION, floorPlanId: "fp-2" }] : []
      );
      app = await buildAppAsVenueOwnStaff();

      const response = await app.inject({
        method: "PATCH",
        url: TABLE_OWN_URL,
        headers: { authorization: "Bearer staff-token" },
        payload: { floorPlanId: "fp-2", sectionId: "section-own" },
      });

      expect(response.statusCode).toBe(200);
      expect(floorPlanSectionService.list).toHaveBeenCalledWith("venue-own", "fp-2");
      expect(tableService.update).toHaveBeenCalledWith("table-own", {
        floorPlanId: "fp-2",
        sectionId: "section-own",
      });
    });

    it("rejects a section of the table's old plan when the body moves it to another plan", async () => {
      vi.mocked(floorPlanService.getById).mockResolvedValue({
        ...mockFloorPlan,
        id: "fp-2",
        venueId: "venue-own",
      });
      vi.mocked(floorPlanSectionService.list).mockImplementation(async (_venueId, planId) =>
        planId === "fp-1" ? [SECTION] : []
      );
      app = await buildAppAsVenueOwnStaff();

      const response = await app.inject({
        method: "PATCH",
        url: TABLE_OWN_URL,
        headers: { authorization: "Bearer staff-token" },
        payload: { floorPlanId: "fp-2", sectionId: "section-own" },
      });

      expect(response.statusCode).toBe(404);
      expect(tableService.update).not.toHaveBeenCalled();
    });

    it("rejects a section for a table with no floor plan", async () => {
      vi.mocked(tableService.getById).mockResolvedValue({
        ...mockTable,
        id: "table-own",
        venueId: "venue-own",
        floorPlanId: null,
      });
      app = await buildAppAsVenueOwnStaff();

      const response = await app.inject({
        method: "PATCH",
        url: TABLE_OWN_URL,
        headers: { authorization: "Bearer staff-token" },
        payload: { sectionId: "section-own" },
      });

      expect(response.statusCode).toBe(404);
      expect(floorPlanSectionService.list).not.toHaveBeenCalled();
      expect(tableService.update).not.toHaveBeenCalled();
    });

    it("clears the section with null without looking sections up", async () => {
      app = await buildAppAsVenueOwnStaff();

      const response = await app.inject({
        method: "PATCH",
        url: TABLE_OWN_URL,
        headers: { authorization: "Bearer staff-token" },
        payload: { sectionId: null },
      });

      expect(response.statusCode).toBe(200);
      expect(floorPlanSectionService.list).not.toHaveBeenCalled();
      expect(tableService.update).toHaveBeenCalledWith("table-own", { sectionId: null });
    });
  });

  it("leaves not-found behaviour unchanged when the floor plan does not exist", async () => {
    // A floor plan that isn't there is not a cross-venue reassignment: the
    // request must still surface the pre-existing 404, not a 403.
    vi.mocked(tableService.getById).mockResolvedValue({
      ...mockTable,
      id: "table-own",
      venueId: "venue-own",
    });
    vi.mocked(floorPlanService.getById).mockResolvedValue(null);
    vi.mocked(tableService.update).mockResolvedValue(null);
    app = await buildAppAsVenueOwnStaff();

    const response = await app.inject({
      method: "PATCH",
      url: TABLE_OWN_URL,
      headers: { authorization: "Bearer staff-token" },
      payload: { floorPlanId: "floor-plan-missing" },
    });

    expect(response.statusCode).toBe(404);
  });
});

/**
 * Venue-authorization pins (docs/fixes/venue-scoped-routes, PR 3), written
 * against the pre-`venueScoped` routes so the migration has to keep every
 * status and problem `detail` byte-identical. A non-member probing a table id
 * gets 403 whether or not the table exists (existence hidden); an admin gets
 * the honest 404.
 */
describe("Table Routes — venue authorization pins (ADR-020)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  const FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this venue",
  };

  async function buildAs(permissions: string[], lookup: VenueMembershipLookup) {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator", permissions },
      protectedHeader: { alg: "RS256" },
    } as never);
    app = await buildApp({
      logger: false,
      services: { tableService, floorPlanService },
      venueMembershipLookup: lookup,
    });
    await app.ready();
  }

  const memberOf = (venue: string) =>
    vi.fn<VenueMembershipLookup>().mockImplementation(async (_sub, venueId) => venueId === venue);

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
    process.env = originalEnv;
  });

  const BY_ID_ROUTES = [
    { method: "GET", path: "/table-123", payload: undefined },
    { method: "PATCH", path: "/table-123", payload: { name: "Renamed" } },
    { method: "PATCH", path: "/table-123/status", payload: { status: "OCCUPIED" } },
    { method: "DELETE", path: "/table-123", payload: undefined },
  ] as const;

  it.each(BY_ID_ROUTES)(
    "$method $path: 403 for a non-member of the table's venue, service untouched",
    async ({ method, path, payload }) => {
      const lookup = memberOf("venue-2");
      await buildAs(["staff"], lookup);

      const response = await app.inject({
        method,
        url: `${TABLES_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
      expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-1");
      expect(resolveVenueId).toHaveBeenCalledWith("table", "table-123");
      expect(tableService.getById).not.toHaveBeenCalled();
      expect(tableService.update).not.toHaveBeenCalled();
      expect(tableService.updateStatus).not.toHaveBeenCalled();
      expect(tableService.delete).not.toHaveBeenCalled();
    }
  );

  it.each(BY_ID_ROUTES)(
    "$method $path: 403 (not 404) for a non-admin probing an unknown table",
    async ({ method, path, payload }) => {
      vi.mocked(resolveVenueId).mockResolvedValue(null);
      const lookup = memberOf("venue-1");
      await buildAs(["staff"], lookup);

      const response = await app.inject({
        method,
        url: `${TABLES_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
      expect(lookup).not.toHaveBeenCalled();
    }
  );

  // An unresolvable table is answered by venueScoped itself (architecture.md
  // failure-mode table: admin → 404 `notFound`), so status, title and detail
  // are unchanged but the body no longer carries the error handler's
  // `instance` member, which the pre-venueScoped thrown 404 added. Recorded in
  // breakdown.md Notes (2026-10-10). A missing row the handler reads itself
  // still throws, and keeps `instance` (see "returns 404 when table not found").
  it.each(BY_ID_ROUTES)(
    "$method $path: 404 'Table not found' for an admin addressing an unknown table",
    async ({ method, path, payload }) => {
      vi.mocked(resolveVenueId).mockResolvedValue(null);
      await buildAs(["admin"], memberOf("none"));

      const response = await app.inject({
        method,
        url: `${TABLES_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(404);
      expect(JSON.parse(response.body)).toEqual({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "Table not found",
      });
    }
  );

  it("GET /:id: 200 for a member of the table's venue, read inside that venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(tableService.getById).mockResolvedValue(mockTable);

    const response = await app.inject({
      method: "GET",
      url: `${TABLES_URL}/table-123`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data.id).toBe("table-123");
  });

  it("POST: 403 for a non-member of the body's venue, create untouched", async () => {
    const lookup = memberOf("venue-1");
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "POST",
      url: TABLES_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "T9", capacity: 2, venueId: "venue-2" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-2");
    expect(tableService.create).not.toHaveBeenCalled();
  });

  it("POST: 201 for a member of the body's venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(tableService.create).mockResolvedValue(mockTable);

    const response = await app.inject({
      method: "POST",
      url: TABLES_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "T9", capacity: 2, venueId: "venue-1" },
    });

    expect(response.statusCode).toBe(201);
  });

  // #9713: create writes `floorPlanId` as a raw foreign key, which Postgres
  // checks without RLS, so a member of venue-1 could hang a table off another
  // venue's floor plan. Under RLS that foreign plan reads back as null.
  it.each([
    ["belongs to another venue", { ...mockFloorPlan, id: "fp-other", venueId: "venue-2" }],
    ["is invisible from this venue (RLS) or missing", null],
  ])("POST: 403 when the body's floorPlanId %s, create untouched", async (_case, plan) => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(floorPlanService.getById).mockResolvedValue(plan);
    vi.mocked(tableService.create).mockResolvedValue(mockTable);

    const response = await app.inject({
      method: "POST",
      url: TABLES_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "T9", capacity: 2, venueId: "venue-1", floorPlanId: "fp-other" },
    });

    expect(response.statusCode).toBe(403);
    expect(tableService.create).not.toHaveBeenCalled();
  });

  it("POST: 201 with a floorPlanId of the body's own venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));
    vi.mocked(floorPlanService.getById).mockResolvedValue({
      ...mockFloorPlan,
      id: "fp-own",
      venueId: "venue-1",
    });
    vi.mocked(tableService.create).mockResolvedValue(mockTable);

    const response = await app.inject({
      method: "POST",
      url: TABLES_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "T9", capacity: 2, venueId: "venue-1", floorPlanId: "fp-own" },
    });

    expect(response.statusCode).toBe(201);
  });

  it("POST: 403 for a non-admin who names no venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));

    const response = await app.inject({
      method: "POST",
      url: TABLES_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "T9", capacity: 2 },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(tableService.create).not.toHaveBeenCalled();
  });

  it("GET /: 403 for a non-admin who names no venue", async () => {
    await buildAs(["staff"], memberOf("venue-1"));

    const response = await app.inject({
      method: "GET",
      url: TABLES_URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
    expect(tableService.list).not.toHaveBeenCalled();
  });
});
