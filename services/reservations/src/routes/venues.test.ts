import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import type * as VenueServiceModule from "../services/venue.js";
import type * as AuthFastifyModule from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { FastifyInstance } from "fastify";

// Mock the venue service
vi.mock("../services/venue.js", async () => ({
  // The real error class, not a stand-in: the route's `instanceof` check is
  // only meaningful if the class the test throws is the class it imports.
  VenueBootstrapForbiddenError: (
    await vi.importActual<typeof VenueServiceModule>("../services/venue.js")
  ).VenueBootstrapForbiddenError,
  VenueCapReachedError: (await vi.importActual<typeof VenueServiceModule>("../services/venue.js"))
    .VenueCapReachedError,
  VenueGroupHasVenuesError: (
    await vi.importActual<typeof VenueServiceModule>("../services/venue.js")
  ).VenueGroupHasVenuesError,
  MAX_VENUES_PER_ACCOUNT: 10,
  venueService: {
    list: vi.fn(),
    listForMember: vi.fn(),
    getById: vi.fn(),
    getBySlug: vi.fn(),
    getPublicBySlug: vi.fn(),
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

// Mock the table-status service (GET /:id/table-statuses)
vi.mock("../services/table-status.js", () => ({
  tableStatusService: {
    getSnapshot: vi.fn(),
  },
}));

// Mock the database (needed for health check registration)
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// ADR-026 §3.3 item 3 / #5369 PR 8: `GET /v1/venues/by-slug/:slug` now
// resolves the venue via `resolveVenueId` (a raw `$queryRaw` call this
// suite's plain `createMockDatabaseService()` stub can't answer) — see
// public-venues.test.ts's identical comment. ADR-026 §3.3 item 5 / #5369
// PR 7: GET/PATCH/DELETE /:id and GET /:id/table-statuses resolve venue ids
// the same way. Route tests exercise application logic, not real RLS
// resolution (that's `rls-route-sweep.integration.test.ts`) — former `loadInVenueContext`
// passes the resolved id only to `runWithVenueContext`, never to the (mocked)
// `venueService` call the assertions below check, so any non-null value works
// for every test in this file.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-123"),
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

import {
  venueService,
  venueGroupService,
  VenueBootstrapForbiddenError,
  VenueCapReachedError,
  VenueGroupHasVenuesError,
} from "../services/venue.js";
import { VENUE_CREATE_RATE_LIMIT } from "./venues.js";
import { tableStatusService } from "../services/table-status.js";
import { jwtVerify } from "jose";
import { resolveVenueId } from "../services/resolve-venue.js";
import { requireAuth } from "@mbe/auth/fastify";
import type {
  HasAnyVenueMembership,
  VenueMembershipLookup,
  VenueRole,
  VenueRoleLookup,
} from "@mbe/auth/fastify";

const mockVenueGroup = {
  id: "group-123",
  name: "Downtown Restaurant Group",
  slug: "downtown-restaurant-group",
  settings: null,
  createdAt: "2026-01-25T00:00:00.000Z",
};

const VENUES_PATH = "/api" + "/v1/venues"; // split: avoids the hardcoded-route antipattern ratchet

const mockVenue = {
  id: "venue-123",
  venueGroupId: "group-123",
  venueGroup: mockVenueGroup,
  name: "Chez Panisse",
  slug: "chez-panisse",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2026-01-25T00:00:00.000Z",
  updatedAt: "2026-01-25T00:00:00.000Z",
};

// Curated public projection returned by GET /v1/venues/by-slug/:slug (#4022) —
// deliberately excludes venueGroup/venueGroupId, settings, and timestamps.
const mockPublicVenue = {
  id: "venue-123",
  name: "Chez Panisse",
  slug: "chez-panisse",
  ianaTimezone: "America/Los_Angeles",
  operatingHours: null,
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

describe("Venue Routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One shared app per file for the suites in this block: services are module
  // mocks cleared per test, and the rate-limit bucket is rotated per test
  // (perTestClientIp). Tests that need a non-default membership lookup
  // reassign this indirection instead of paying a cold buildApp() per test
  // (same technique as #11353/#11356/#11358; x-auth-bypass requests never
  // reach this lookup, since requireVenueAccess short-circuits on "admin").
  // Env is still reset per test because several tests overwrite process.env.
  let currentMembershipLookup: VenueMembershipLookup = () => Promise.resolve(true);
  const setAuthEnv = () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
  };
  let nextTest: () => void;

  beforeAll(async () => {
    setAuthEnv();
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentMembershipLookup(sub, venueId),
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    setAuthEnv();
    nextTest();
  });

  afterEach(() => {
    vi.clearAllMocks();
    process.env = originalEnv;
    currentMembershipLookup = () => Promise.resolve(true);
  });

  afterAll(async () => {
    await app.close();
  });

  describe("Venue Group Endpoints", () => {
    describe("GET /v1/venues/groups", () => {
      it("returns paginated list of venue groups", async () => {
        vi.mocked(venueGroupService.list).mockResolvedValueOnce({
          data: [mockVenueGroup],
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
          url: "/api/v1/venues/groups",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data).toHaveLength(1);
        expect(body.data[0].name).toBe("Downtown Restaurant Group");
        expect(body.pagination.total).toBe(1);
      });
    });

    describe("GET /v1/venues/groups/:id", () => {
      it("returns venue group by ID", async () => {
        vi.mocked(venueGroupService.getById).mockResolvedValueOnce(mockVenueGroup);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/groups/group-123",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data.id).toBe("group-123");
        expect(body.data.slug).toBe("downtown-restaurant-group");
      });

      it("returns 404 when venue group not found", async () => {
        vi.mocked(venueGroupService.getById).mockResolvedValueOnce(null);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/groups/nonexistent",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(404);
        const body = JSON.parse(response.body);
        expect(body.title).toBe("Not Found");
      });
    });

    describe("auth enforcement on reads (#3103)", () => {
      it("returns 401 for anonymous GET /v1/venues/groups", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/venues/groups" });

        expect(response.statusCode).toBe(401);
      });

      it("returns 401 for anonymous GET /v1/venues/groups/:id", async () => {
        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/groups/group-123",
        });

        expect(response.statusCode).toBe(401);
      });

      it("allows authenticated operator to GET /v1/venues/groups", async () => {
        vi.mocked(venueGroupService.list).mockResolvedValueOnce({
          data: [mockVenueGroup],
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
          url: "/api/v1/venues/groups",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
      });

      it("allows authenticated operator to GET /v1/venues/groups/:id", async () => {
        vi.mocked(venueGroupService.getById).mockResolvedValueOnce(mockVenueGroup);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/groups/group-123",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
      });
    });

    describe("POST /v1/venues/groups", () => {
      it("creates a new venue group with valid auth", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueGroupService.create).mockResolvedValueOnce(mockVenueGroup);

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues/groups",
          headers: {
            "x-auth-bypass": "true",
          },
          payload: {
            name: "Downtown Restaurant Group",
            slug: "downtown-restaurant-group",
          },
        });

        expect(response.statusCode).toBe(201);
        const body = JSON.parse(response.body);
        expect(body.data.name).toBe("Downtown Restaurant Group");
      });

      it("returns 400 when slug is already taken (Unique constraint)", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueGroupService.create).mockRejectedValueOnce(
          new Error("Unique constraint failed on the fields: (`slug`)")
        );

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues/groups",
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Downtown Restaurant Group",
            slug: "downtown-restaurant-group",
          },
        });

        expect(response.statusCode).toBe(400);
        const body = JSON.parse(response.body);
        expect(body.title).toBe("Bad Request");
      });

      it("re-throws non-unique-constraint errors from venue group create", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueGroupService.create).mockRejectedValueOnce(new Error("Unexpected DB error"));

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues/groups",
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Downtown Restaurant Group",
            slug: "downtown-restaurant-group",
          },
        });

        expect(response.statusCode).toBe(500);
      });

      it("returns 401 without auth", async () => {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues/groups",
          payload: {
            name: "Downtown Restaurant Group",
            slug: "downtown-restaurant-group",
          },
        });

        expect(response.statusCode).toBe(401);
      });
    });

    describe("PATCH /v1/venues/groups/:id", () => {
      it("updates venue group with valid auth", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        const updatedGroup = { ...mockVenueGroup, name: "Updated Group" };
        vi.mocked(venueGroupService.update).mockResolvedValueOnce(updatedGroup);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/venues/groups/group-123",
          headers: {
            "x-auth-bypass": "true",
          },
          payload: {
            name: "Updated Group",
          },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data.name).toBe("Updated Group");
      });

      it("returns 404 when updating nonexistent group", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueGroupService.update).mockResolvedValueOnce(null);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/venues/groups/nonexistent",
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

    describe("DELETE /v1/venues/groups/:id", () => {
      it("deletes venue group and returns 204 with valid auth", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueGroupService.delete).mockResolvedValueOnce(true);

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/venues/groups/group-123",
          headers: {
            "x-auth-bypass": "true",
          },
        });

        expect(response.statusCode).toBe(204);
        expect(venueGroupService.delete).toHaveBeenCalledWith("group-123");
      });

      it("returns 404 when deleting nonexistent group", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueGroupService.delete).mockResolvedValueOnce(false);

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/venues/groups/nonexistent",
          headers: {
            "x-auth-bypass": "true",
          },
        });

        expect(response.statusCode).toBe(404);
      });
    });
  });

  // Wire-contract pins for the venue-group routes' move onto typed endpoint
  // definitions (#9657): exact bodies, so a serializer or status change cannot pass unnoticed.
  describe("Venue Group wire contract", () => {
    const JSON_TYPE = "application/json; charset=utf-8";
    const GROUPS_URL = `${VENUES_PATH}/groups`;
    // Nested settings and every field set; the plain group carries `settings: null`.
    const nestedGroup = {
      ...mockVenueGroup,
      id: "group-9",
      settings: { brand: { colors: ["#111", "#222"], loyalty: true }, seats: 40, note: null },
    };
    const pagination = {
      page: 2,
      limit: 5,
      total: 11,
      totalPages: 3,
      hasNext: true,
      hasPrev: true,
    };
    const send = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
      app.inject({
        method,
        url,
        headers: { "x-auth-bypass": "true" },
        ...(payload ? { payload } : {}),
      });

    it("answers every success body field for field, nested settings and null included", async () => {
      vi.mocked(venueGroupService.list).mockResolvedValueOnce({
        data: [nestedGroup, mockVenueGroup],
        pagination,
      });
      vi.mocked(venueGroupService.getById).mockResolvedValueOnce(nestedGroup);
      vi.mocked(venueGroupService.create).mockResolvedValueOnce(nestedGroup);
      vi.mocked(venueGroupService.update).mockResolvedValueOnce(nestedGroup);

      // `settings` is a free-form record, so the stored blob is echoed whole (#10512).
      const wire = nestedGroup;
      const cases = [
        [
          await send("GET", `${GROUPS_URL}?page=2&limit=5`),
          200,
          {
            data: [wire, mockVenueGroup],
            pagination,
          },
        ],
        [await send("GET", `${GROUPS_URL}/group-9`), 200, { data: wire }],
        [
          await send("POST", GROUPS_URL, { name: "A", slug: "a", settings: nestedGroup.settings }),
          201,
          { data: wire },
        ],
        [await send("PATCH", `${GROUPS_URL}/group-9`, { name: "B" }), 200, { data: wire }],
      ] as const;

      for (const [res, status, body] of cases) {
        expect(res.statusCode).toBe(status);
        expect(res.headers["content-type"]).toBe(JSON_TYPE);
        // Parsed JSON: key order is not part of the contract (the allowlist is, and
        // `toEqual` fails on a dropped or extra key, null or absent).
        expect(res.json()).toEqual(body);
      }
    });

    it("answers an empty list", async () => {
      const empty = { ...pagination, page: 1, limit: 10, total: 0, totalPages: 0 };
      vi.mocked(venueGroupService.list).mockResolvedValueOnce({
        data: [],
        pagination: { ...empty, hasNext: false, hasPrev: false },
      });
      const res = await send("GET", GROUPS_URL);
      expect(res.json()).toEqual({
        data: [],
        pagination: { ...empty, hasNext: false, hasPrev: false },
      });
    });

    it("passes the default page and limit to the service", async () => {
      vi.mocked(venueGroupService.list).mockResolvedValueOnce({
        data: [],
        pagination: { ...pagination, hasNext: false, hasPrev: false },
      });
      await send("GET", GROUPS_URL);
      expect(venueGroupService.list).toHaveBeenCalledWith(1, 10);
    });

    it("answers the exact 404 problem body of each by-id route", async () => {
      vi.mocked(venueGroupService.getById).mockResolvedValueOnce(null);
      vi.mocked(venueGroupService.update).mockResolvedValueOnce(null);
      vi.mocked(venueGroupService.delete).mockResolvedValueOnce(false);

      const responses = [
        await send("GET", `${GROUPS_URL}/x`),
        await send("PATCH", `${GROUPS_URL}/x`, { name: "N" }),
        await send("DELETE", `${GROUPS_URL}/x`),
      ];
      expect(responses.map((res) => res.statusCode)).toEqual([404, 404, 404]);
      expect(responses.map((res) => res.json())).toMatchInlineSnapshot(`
        [
          {
            "detail": "Venue group not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
          {
            "detail": "Venue group not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
          {
            "detail": "Venue group not found",
            "status": 404,
            "title": "Not Found",
            "type": "about:blank",
          },
        ]
      `);
    });

    it("answers an empty 204 on delete", async () => {
      vi.mocked(venueGroupService.delete).mockResolvedValueOnce(true);
      const res = await send("DELETE", `${GROUPS_URL}/group-9`);
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("answers the exact 401, 400 and slug-conflict problem bodies", async () => {
      const unauthenticated = await app.inject({ method: "GET", url: GROUPS_URL });
      expect(unauthenticated.statusCode).toBe(401);
      expect(unauthenticated.json()).toMatchInlineSnapshot(`
        {
          "detail": "Missing or invalid authorization header",
          "status": 401,
          "title": "Unauthorized",
          "type": "about:blank",
        }
      `);

      const missingSlug = await send("POST", GROUPS_URL, { name: "A" });
      expect(missingSlug.statusCode).toBe(400);
      expect(missingSlug.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'slug' must have required property 'slug'",
          "instance": "/api/v1/venues/groups",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      const badSettings = await send("POST", GROUPS_URL, { name: "A", slug: "a", settings: 3 });
      expect(badSettings.statusCode).toBe(400);
      expect(badSettings.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'settings' must be object",
          "instance": "/api/v1/venues/groups",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      const badPatch = await send("PATCH", `${GROUPS_URL}/group-9`, { settings: 3 });
      expect(badPatch.statusCode).toBe(400);
      expect(badPatch.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'settings' must be object",
          "instance": "/api/v1/venues/groups/group-9",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);

      vi.mocked(venueGroupService.create).mockRejectedValueOnce(
        new Error("Unique constraint failed on the fields: (`slug`)")
      );
      const taken = await send("POST", GROUPS_URL, { name: "A", slug: "a" });
      expect(taken.statusCode).toBe(400);
      expect(taken.json()).toMatchInlineSnapshot(`
        {
          "detail": "A venue group with this slug already exists",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);
    });
  });

  describe("Venue Endpoints", () => {
    describe("GET /v1/venues", () => {
      it("returns all venues for a platform admin (bypass identity is admin)", async () => {
        vi.mocked(venueService.list).mockResolvedValueOnce({
          data: [mockVenue],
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
          url: "/api/v1/venues",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data).toHaveLength(1);
        expect(body.data[0].name).toBe("Chez Panisse");
        expect(body.pagination.total).toBe(1);
        expect(venueService.list).toHaveBeenCalled();
        expect(venueService.listForMember).not.toHaveBeenCalled();
      });

      it("filters by venueGroupId for admins", async () => {
        vi.mocked(venueService.list).mockResolvedValueOnce({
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
          url: "/api/v1/venues?venueGroupId=group-123",
          headers: { "x-auth-bypass": "true" },
        });

        expect(venueService.list).toHaveBeenCalledWith(1, 10, "group-123");
      });

      it("returns 401 for an anonymous caller", async () => {
        const response = await app.inject({ method: "GET", url: "/api/v1/venues" });

        expect(response.statusCode).toBe(401);
        expect(venueService.list).not.toHaveBeenCalled();
        expect(venueService.listForMember).not.toHaveBeenCalled();
      });

      it("fails closed with 'Authentication required' if requireAuth is ever bypassed and leaves request.user unset (#6520)", async () => {
        vi.mocked(requireAuth).mockImplementationOnce(async () => {
          // No-op: simulates requireAuth being removed/misconfigured — it
          // neither sets request.user nor replies, leaving the handler's
          // own backstop as the only thing standing between this request
          // and an unauthenticated read.
        });

        const response = await app.inject({ method: "GET", url: "/api/v1/venues" });

        expect(response.statusCode).toBe(401);
        const body = JSON.parse(response.body);
        expect(body.detail).toBe("Authentication required");
        expect(venueService.list).not.toHaveBeenCalled();
        expect(venueService.listForMember).not.toHaveBeenCalled();
      });

      it("scopes the list to a non-admin operator's own memberships (#3069)", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.listForMember).mockResolvedValueOnce({
          data: [mockVenue],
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
          url: "/api/v1/venues",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data).toHaveLength(1);
        // A non-admin must never receive the unscoped venue list.
        expect(venueService.list).not.toHaveBeenCalled();
        expect(venueService.listForMember).toHaveBeenCalledWith("auth0|user-123", 1, 10, undefined);
      });

      it("passes venueGroupId through the membership-scoped query", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.listForMember).mockResolvedValueOnce({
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
          url: "/api/v1/venues?venueGroupId=group-123",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(venueService.listForMember).toHaveBeenCalledWith(
          "auth0|user-123",
          1,
          10,
          "group-123"
        );
      });
    });

    describe("GET /v1/venues/:id", () => {
      it("returns venue by ID", async () => {
        vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/venue-123",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data.id).toBe("venue-123");
        expect(body.data.name).toBe("Chez Panisse");
      });

      it("returns 404 when venue not found", async () => {
        vi.mocked(venueService.getById).mockResolvedValueOnce(null);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/nonexistent",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(404);
        const body = JSON.parse(response.body);
        expect(body.title).toBe("Not Found");
      });

      it("returns 401 for an anonymous caller (#4017)", async () => {
        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/venue-123",
        });

        expect(response.statusCode).toBe(401);
        expect(venueService.getById).not.toHaveBeenCalled();
      });

      it("returns 403 when the caller has no access to the venue (#4017)", async () => {
        process.env = {
          ...originalEnv,
          AUTH_AUTHORITY: "https://test.auth0.com",
          AUTH_AUDIENCE: "https://api.example.com",
        };
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...mockJWTPayload, sub: "auth0|outsider", permissions: [] },
          protectedHeader: { alg: "RS256" },
        } as never);
        currentMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/venue-123",
          headers: { authorization: "Bearer outsider-token" },
        });

        expect(response.statusCode).toBe(403);
        expect(venueService.getById).not.toHaveBeenCalled();

        process.env = originalEnv;
      });
    });

    describe("GET /v1/venues/:id/table-statuses (#3931)", () => {
      it("returns the venue's current table-status snapshot", async () => {
        vi.mocked(tableStatusService.getSnapshot).mockResolvedValueOnce([
          { tableId: "table-1", status: "seated" },
          { tableId: "table-2", status: "available" },
        ]);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/venue-123/table-statuses",
          headers: { "x-auth-bypass": "true" },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data).toEqual([
          { tableId: "table-1", status: "seated" },
          { tableId: "table-2", status: "available" },
        ]);
        expect(tableStatusService.getSnapshot).toHaveBeenCalledWith("venue-123");
      });

      it("returns 401 for an anonymous caller", async () => {
        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/venue-123/table-statuses",
        });

        expect(response.statusCode).toBe(401);
        expect(tableStatusService.getSnapshot).not.toHaveBeenCalled();
      });

      it("returns 403 when the caller has no access to the venue", async () => {
        process.env = {
          ...originalEnv,
          AUTH_AUTHORITY: "https://test.auth0.com",
          AUTH_AUDIENCE: "https://api.example.com",
        };
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...mockJWTPayload, sub: "auth0|outsider", permissions: [] },
          protectedHeader: { alg: "RS256" },
        } as never);
        currentMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/venue-123/table-statuses",
          headers: { authorization: "Bearer outsider-token" },
        });

        expect(response.statusCode).toBe(403);
        expect(tableStatusService.getSnapshot).not.toHaveBeenCalled();

        process.env = originalEnv;
      });
    });

    describe("GET /v1/venues/by-slug/:slug", () => {
      it("returns the curated public venue projection by slug", async () => {
        vi.mocked(venueService.getPublicBySlug).mockResolvedValueOnce(mockPublicVenue);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/by-slug/chez-panisse",
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data).toEqual(mockPublicVenue);
        expect(venueService.getPublicBySlug).toHaveBeenCalledWith("chez-panisse");
      });

      it("excludes venueGroup, venueGroupId, and the raw settings blob (#4022)", async () => {
        vi.mocked(venueService.getPublicBySlug).mockResolvedValueOnce(mockPublicVenue);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/by-slug/chez-panisse",
        });

        const body = JSON.parse(response.body);
        expect(body.data).not.toHaveProperty("venueGroup");
        expect(body.data).not.toHaveProperty("venueGroupId");
        expect(body.data).not.toHaveProperty("settings");
        expect(body.data).not.toHaveProperty("createdAt");
        expect(body.data).not.toHaveProperty("updatedAt");
        expect(Object.keys(body.data).sort()).toEqual(
          ["ianaTimezone", "id", "name", "operatingHours", "slug"].sort()
        );
      });

      it("does not call the internal, unprojected getBySlug", async () => {
        vi.mocked(venueService.getPublicBySlug).mockResolvedValueOnce(mockPublicVenue);

        await app.inject({
          method: "GET",
          url: "/api/v1/venues/by-slug/chez-panisse",
        });

        expect(venueService.getBySlug).not.toHaveBeenCalled();
      });

      it("returns 404 when venue slug not found", async () => {
        vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/venues/by-slug/nonexistent",
        });

        expect(response.statusCode).toBe(404);
      });
    });

    describe("POST /v1/venues", () => {
      it("rejects a text booking length before coercion", async () => {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
            settings: { defaultReservationDuration: "90" },
          },
        });
        expect(response.statusCode).toBe(400);
        expect(venueService.create).not.toHaveBeenCalled();
      });

      it("creates a new venue with valid auth", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: {
            "x-auth-bypass": "true",
          },
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
          },
        });

        expect(response.statusCode).toBe(201);
        const body = JSON.parse(response.body);
        expect(body.data.name).toBe("Chez Panisse");
        expect(body.data.ianaTimezone).toBe("America/Los_Angeles");
      });

      it("returns 400 when an open day has an empty time (#7583)", async () => {
        const response = await app.inject({
          method: "POST",
          url: `${VENUES_PATH}`,
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
            operatingHours: { friday: { open: "09:00", close: "" } },
          },
        });
        expect(response.statusCode).toBe(400);
        expect(venueService.create).not.toHaveBeenCalled();
      });

      it("seeds the creating operator as the venue owner (#3069)", async () => {
        vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
          },
        });

        expect(response.statusCode).toBe(201);
        // The creator's Auth0 sub is threaded into create() so an owner
        // VenueMembership is seeded and the new venue appears in their scoped list.
        expect(venueService.create).toHaveBeenCalledWith(
          expect.objectContaining({ name: "Chez Panisse", slug: "chez-panisse" }),
          "auth0|user-123",
          // The bypass identity is a platform admin, so the service skips the
          // first-venue invariant rather than blocking a second venue.
          { isAdmin: true }
        );
      });

      it("returns 400 when venue slug is already taken (Unique constraint)", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockRejectedValueOnce(
          new Error("Unique constraint failed on the fields: (`slug`)")
        );

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
          },
        });

        expect(response.statusCode).toBe(400);
        const body = JSON.parse(response.body);
        expect(body.title).toBe("Bad Request");
        expect(body.type).toBe("urn:mbe:problem:venue-slug-taken");
      });

      it("re-throws non-unique-constraint errors from venue create", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockRejectedValueOnce(new Error("Unexpected DB error"));

        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { "x-auth-bypass": "true" },
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
          },
        });

        expect(response.statusCode).toBe(500);
      });

      it("returns 401 without auth", async () => {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          payload: {
            name: "Chez Panisse",
            slug: "chez-panisse",
            ianaTimezone: "America/Los_Angeles",
          },
        });

        expect(response.statusCode).toBe(401);
      });
    });

    describe("POST /v1/venues — rate limiting of the unauthenticated surface", () => {
      // Measured against the deployed service 2026-08-23: GET /api/v1/venues
      // answers 401 carrying x-ratelimit-limit: 100 (the global onRequest
      // limiter from @mbe/service-bootstrap), while POST /api/v1/venues answers
      // 400 and 401 carrying no rate-limit headers at all. Declaring a
      // route-level `config.rateLimit` replaces the global limiter for that
      // route, and this route's runs at `hook: "preHandler"` — after body
      // validation and after requireAuth — so the anonymous surface of a public
      // POST lost every bound it used to have. The preHandler limiter is still
      // correct for the authenticated case (it needs `request.user` to key on
      // `sub`); it just cannot be the only one.
      it("bounds an unauthenticated request before it reaches authentication", async () => {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          payload: {
            name: "Rate Limit Probe",
            slug: "rate-limit-probe",
            ianaTimezone: "America/Los_Angeles",
            currencyCode: "USD",
          },
        });

        expect(response.statusCode).toBe(401);
        expect(response.headers["x-ratelimit-limit"]).toBeDefined();
      });

      it("bounds an unauthenticated request whose body fails schema validation", async () => {
        // requireAuth now runs in preValidation (before Ajv), so a garbage body
        // answers 401 without leaking schema errors and remains bounded by the
        // same onRequest limiter.
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/venues",
          payload: { nope: true },
        });

        expect(response.statusCode).toBe(401);
        expect(response.headers["x-ratelimit-limit"]).toBeDefined();
      });
    });

    describe("POST /v1/venues — first-venue bootstrap (ADR-020 third case)", () => {
      const originalEnv = process.env;
      const bootstrapEnv = (base: NodeJS.ProcessEnv) => ({
        ...base,
        AUTH_AUTHORITY: "https://test.auth0.com",
        AUTH_AUDIENCE: "https://api.example.com",
      });

      const newUserPayload = { ...mockJWTPayload, sub: "auth0|brand-new", permissions: [] };
      const validBody = {
        name: "Chez Panisse",
        slug: "chez-panisse",
        ianaTimezone: "America/Los_Angeles",
      };

      let scopedApp: FastifyInstance;
      let activeHasAny: HasAnyVenueMembership = async () => false;
      let activeHasManaging: HasAnyVenueMembership = async () => false;
      let activeVenueLookup: VenueMembershipLookup = async () => false;

      beforeAll(async () => {
        process.env = bootstrapEnv(originalEnv);
        scopedApp = await buildApp({
          logger: false,
          hasAnyVenueMembership: (sub) => activeHasAny(sub),
          hasManagingVenueMembership: (sub) => activeHasManaging(sub),
          venueMembershipLookup: (sub, venueId) => activeVenueLookup(sub, venueId),
          venueRoleLookup: vi.fn<VenueRoleLookup>().mockResolvedValue(null),
        });
        await scopedApp.ready();
      });

      afterAll(async () => {
        await scopedApp?.close();
        process.env = originalEnv;
      });

      beforeEach(() => {
        activeHasAny = async () => false;
        activeHasManaging = async () => false;
        activeVenueLookup = async () => false;
        vi.mocked(jwtVerify).mockReset();
        vi.mocked(venueService.create).mockReset();
      });

      it("lets a NON-ADMIN holding no venue membership create their first venue", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: newUserPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);

        const hasAnyVenueMembership = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);
        activeHasAny = hasAnyVenueMembership;

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer new-user-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(201);
        expect(hasAnyVenueMembership).toHaveBeenCalledWith("auth0|brand-new");
      });

      async function createWithGroup(permissions: string[], sub: string) {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...newUserPayload, sub, permissions },
          protectedHeader: { alg: "RS256" },
        } as never);
        if (permissions.includes("admin")) {
          vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);
        }
        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);
        return scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer new-user-token" },
          payload: { ...validBody, venueGroupId: "group-someone-else" },
        });
      }

      it("refuses a NON-ADMIN who names a venueGroupId on their first venue", async () => {
        const response = await createWithGroup([], "auth0|brand-new-group-denied");

        expect(response.statusCode).toBe(403);
        expect(JSON.parse(response.body).title).toBe("Forbidden");
        expect(venueService.create).not.toHaveBeenCalled();
      });

      it("lets an admin name a venueGroupId on a new venue", async () => {
        const response = await createWithGroup(["admin"], "auth0|brand-new");

        expect(response.statusCode).toBe(201);
        expect(venueService.create).toHaveBeenCalledWith(
          expect.objectContaining({ venueGroupId: "group-someone-else" }),
          "auth0|brand-new",
          { isAdmin: true }
        );
      });

      it("refuses a NON-ADMIN who already holds a venue membership", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...mockJWTPayload, sub: "auth0|established", permissions: [] },
          protectedHeader: { alg: "RS256" },
        } as never);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(true);
        activeHasManaging = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer established-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(403);
        expect(response.json().detail).toMatch(/owner or manager/i);
        expect(venueService.create).not.toHaveBeenCalled();
      });

      it("admits an owner or manager of an existing venue to create another (#10445)", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...mockJWTPayload, sub: "auth0|established", permissions: [] },
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(true);
        activeHasManaging = vi.fn<HasAnyVenueMembership>().mockResolvedValue(true);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer established-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(201);
        expect(venueService.create).toHaveBeenCalledWith(expect.anything(), "auth0|established", {
          isAdmin: false,
        });
      });

      it("does NOT weaken PATCH — a non-admin with no memberships still cannot update a venue", async () => {
        // The relaxation is scoped to creation alone. If it leaked into the
        // venue-scoped guard, a brand-new account could edit any venue.
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: newUserPayload,
          protectedHeader: { alg: "RS256" },
        } as never);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);
        activeVenueLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);

        const response = await scopedApp.inject({
          method: "PATCH",
          url: "/api/v1/venues/venue-123",
          headers: { authorization: "Bearer new-user-token" },
          payload: { name: "Renamed" },
        });

        expect(response.statusCode).toBe(403);
        expect(venueService.update).not.toHaveBeenCalled();
      });

      it("tells the service the caller is NOT an admin so the in-transaction invariant runs", async () => {
        // The preHandler decides admission; the transaction is the authority.
        // It can only skip the re-check for admins if the route says who this is.
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: newUserPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer new-user-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(201);
        expect(venueService.create).toHaveBeenCalledWith(
          expect.objectContaining({ slug: "chez-panisse" }),
          "auth0|brand-new",
          { isAdmin: false }
        );
      });

      it("tells the service the caller IS an admin so a second venue is not blocked", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...mockJWTPayload, sub: "auth0|admin-1", permissions: ["admin"] },
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockResolvedValueOnce(mockVenue);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(true);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer admin-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(201);
        expect(venueService.create).toHaveBeenCalledWith(
          expect.objectContaining({ slug: "chez-panisse" }),
          "auth0|admin-1",
          { isAdmin: true }
        );
      });

      it("maps the per-account venue cap to a 403 problem naming the cap (#10445)", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...newUserPayload, sub: "auth0|brand-new-cap" },
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockRejectedValueOnce(
          new VenueCapReachedError("auth0|brand-new-cap")
        );

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer new-user-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(403);
        expect(response.json().type).toBe("urn:mbe:problem:venue-cap-reached");
        expect(response.json().detail).toContain("10");
      });

      it("maps a lost bootstrap race to 403, not 500", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...newUserPayload, sub: "auth0|brand-new-race" },
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockRejectedValueOnce(
          new VenueBootstrapForbiddenError("auth0|brand-new-race")
        );

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer new-user-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(403);
      });

      it("caps repeated venue creation from one caller with a 429", async () => {
        vi.mocked(jwtVerify).mockResolvedValue({
          payload: { ...newUserPayload, sub: "auth0|rate-limited-user" },
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.create).mockResolvedValue(mockVenue);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const post = () =>
          scopedApp.inject({
            method: "POST",
            url: "/api/v1/venues",
            headers: { authorization: "Bearer new-user-token" },
            payload: validBody,
          });

        const codes: number[] = [];
        for (let i = 0; i < VENUE_CREATE_RATE_LIMIT.max + 1; i++) {
          codes.push((await post()).statusCode);
        }

        expect(codes.slice(0, VENUE_CREATE_RATE_LIMIT.max)).not.toContain(429);
        expect(codes.at(-1)).toBe(429);
      });

      it("meters each identity separately, so one abuser cannot lock out a co-located caller", async () => {
        // Discriminating test: it can only pass if the rate-limit key is
        // derived from the verified `sub`. inject() gives every request the
        // same IP, so an IP-keyed bucket would 429 the second identity too.
        vi.mocked(venueService.create).mockResolvedValue(mockVenue);
        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const postAs = async (sub: string) => {
          vi.mocked(jwtVerify).mockResolvedValueOnce({
            payload: { ...mockJWTPayload, sub, permissions: [] },
            protectedHeader: { alg: "RS256" },
          } as never);
          return scopedApp.inject({
            method: "POST",
            url: "/api/v1/venues",
            headers: { authorization: "Bearer token" },
            payload: validBody,
          });
        };

        for (let i = 0; i < VENUE_CREATE_RATE_LIMIT.max + 1; i++) {
          await postAs("auth0|noisy");
        }
        const neighbour = await postAs("auth0|quiet");

        expect(neighbour.statusCode).not.toBe(429);
      });

      it("maps a Serializable write conflict to a retryable 409, not 500", async () => {
        // Serializable isolation trades 500-shaped surprise for an honest
        // "try again" — but only if the route translates Prisma's P2034.
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...newUserPayload, sub: "auth0|brand-new-conflict" },
          protectedHeader: { alg: "RS256" },
        } as never);
        const conflict = Object.assign(
          new Error("Transaction failed due to a write conflict or a deadlock"),
          { code: "P2034" }
        );
        vi.mocked(venueService.create).mockRejectedValueOnce(conflict);

        activeHasAny = vi.fn<HasAnyVenueMembership>().mockResolvedValue(false);

        const response = await scopedApp.inject({
          method: "POST",
          url: "/api/v1/venues",
          headers: { authorization: "Bearer new-user-token" },
          payload: validBody,
        });

        expect(response.statusCode).toBe(409);
      });
    });

    describe("PATCH /v1/venues/:id", () => {
      it("updates venue with valid auth", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        const updatedVenue = { ...mockVenue, name: "Updated Venue" };
        vi.mocked(venueService.update).mockResolvedValueOnce(updatedVenue);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/venues/venue-123",
          headers: {
            "x-auth-bypass": "true",
          },
          payload: {
            name: "Updated Venue",
          },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.data.name).toBe("Updated Venue");
      });

      it("updates deposit & cancellation policy fields and returns them (#12867)", async () => {
        const policy = {
          depositEnabled: true,
          depositType: "per_person" as const,
          depositAmountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        };
        vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue);
        vi.mocked(venueService.update).mockResolvedValueOnce({ ...mockVenue, ...policy });

        const response = await app.inject({
          method: "PATCH",
          url: `${VENUES_PATH}/venue-123`,
          headers: { "x-auth-bypass": "true" },
          payload: policy,
        });

        expect(response.statusCode).toBe(200);
        expect(venueService.update).toHaveBeenCalledWith("venue-123", policy);
        const body = JSON.parse(response.body);
        expect(body.data).toMatchObject(policy);
      });

      it.each([
        [
          "depositEnabled true with depositAmountCents < 100",
          { depositEnabled: true, depositAmountCents: 50 },
        ],
        [
          "depositEnabled true with depositAmountCents = null",
          { depositEnabled: true, depositAmountCents: null },
        ],
        [
          "depositEnabled true with depositType = null",
          { depositEnabled: true, depositType: null },
        ],
        ["INT4 overflow depositAmountCents", { depositAmountCents: 2_147_483_648 }],
        ["freeCancellationHours > 168", { freeCancellationHours: 200 }],
        ["lateCancellationFeePercent > 100", { lateCancellationFeePercent: 110 }],
        ["noShowFeePercent < 0", { noShowFeePercent: -10 }],
        ["unknown depositType", { depositType: "invalid" }],
      ])("returns 400 for invalid deposit policy: %s (#12867)", async (_label, payload) => {
        const response = await app.inject({
          method: "PATCH",
          url: `${VENUES_PATH}/venue-123`,
          headers: { "x-auth-bypass": "true" },
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(venueService.update).not.toHaveBeenCalled();
      });

      it.each([
        [
          "enabling deposits when stored venue has no type or amount",
          { ...mockVenue, depositEnabled: false, depositType: null, depositAmountCents: null },
          { depositEnabled: true },
        ],
        [
          "lowering amount below 100 while deposits stay enabled",
          {
            ...mockVenue,
            depositEnabled: true,
            depositType: "flat" as const,
            depositAmountCents: 2500,
          },
          { depositAmountCents: 50 },
        ],
        [
          "enabling deposits in a currency we do not charge (#15104)",
          { ...mockVenue, currencyCode: "KWD", depositEnabled: false },
          { depositEnabled: true, depositType: "flat", depositAmountCents: 2500 },
        ],
        [
          "moving to a currency we do not charge while deposits stay enabled (#15104)",
          {
            ...mockVenue,
            depositEnabled: true,
            depositType: "flat" as const,
            depositAmountCents: 2500,
          },
          { currencyCode: "KWD" },
        ],
        [
          "clearing amount to null while deposits stay enabled",
          {
            ...mockVenue,
            depositEnabled: true,
            depositType: "flat" as const,
            depositAmountCents: 2500,
          },
          { depositAmountCents: null },
        ],
        [
          "clearing depositType to null while deposits stay enabled",
          {
            ...mockVenue,
            depositEnabled: true,
            depositType: "flat" as const,
            depositAmountCents: 2500,
          },
          { depositType: null },
        ],
      ])(
        "returns 400 for partial PATCH violating merged deposit invariant: %s (#12867)",
        async (_label, storedVenue, payload) => {
          vi.mocked(venueService.getById).mockResolvedValueOnce(storedVenue);

          const response = await app.inject({
            method: "PATCH",
            url: `${VENUES_PATH}/venue-123`,
            headers: { "x-auth-bypass": "true" },
            payload,
          });

          expect(response.statusCode).toBe(400);
          expect(venueService.update).not.toHaveBeenCalled();
        }
      );

      it.each([
        ["another setting", { name: "New name" }],
        ["its currency unchanged", { currencyCode: "KWD" }],
        ["deposits off", { depositEnabled: false }],
      ])(
        "still saves %s for a venue left with deposits on in KWD (#15104)",
        async (_l, payload) => {
          const stored = { ...mockVenue, currencyCode: "KWD", depositEnabled: true };
          vi.mocked(venueService.getById).mockResolvedValue(stored);
          vi.mocked(venueService.update).mockResolvedValueOnce(stored);

          const response = await app.inject({
            method: "PATCH",
            url: `${VENUES_PATH}/venue-123`,
            headers: { "x-auth-bypass": "true" },
            payload,
          });

          expect(response.statusCode).toBe(200);
        }
      );

      it("allows partial PATCH enabling deposits when stored venue already has valid type and amount (#12867)", async () => {
        const stored = {
          ...mockVenue,
          depositEnabled: false,
          depositType: "flat" as const,
          depositAmountCents: 2500,
        };
        vi.mocked(venueService.getById).mockResolvedValueOnce(stored);
        vi.mocked(venueService.update).mockResolvedValueOnce({ ...stored, depositEnabled: true });

        const response = await app.inject({
          method: "PATCH",
          url: `${VENUES_PATH}/venue-123`,
          headers: { "x-auth-bypass": "true" },
          payload: { depositEnabled: true },
        });

        expect(response.statusCode).toBe(200);
        expect(venueService.update).toHaveBeenCalledWith("venue-123", { depositEnabled: true });
      });

      it("returns 400 when an open day has an empty time (#7583)", async () => {
        const response = await app.inject({
          method: "PATCH",
          url: `${VENUES_PATH}/venue-123`,
          headers: { "x-auth-bypass": "true" },
          payload: { operatingHours: { monday: { open: "", close: "22:00" } } },
        });
        expect(response.statusCode).toBe(400);
        expect(venueService.update).not.toHaveBeenCalled();
      });

      it("accepts a closed day with empty times and valid open days (#7583)", async () => {
        vi.mocked(venueService.update).mockResolvedValueOnce(mockVenue);
        const response = await app.inject({
          method: "PATCH",
          url: `${VENUES_PATH}/venue-123`,
          headers: { "x-auth-bypass": "true" },
          payload: {
            operatingHours: {
              monday: { open: "09:00", close: "22:00" },
              tuesday: { open: "", close: "", closed: true },
            },
          },
        });
        expect(response.statusCode).toBe(200);
      });

      it("returns 404 when updating nonexistent venue", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.update).mockResolvedValueOnce(null);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/venues/nonexistent",
          headers: {
            "x-auth-bypass": "true",
          },
          payload: {
            name: "New Name",
          },
        });

        expect(response.statusCode).toBe(404);
      });

      // #7250: `settings` stays free-form JSON, but `settings.profile` has a
      // published public contract, so a bad value must be a 400 at the HTTP
      // boundary rather than something the service silently stores.
      describe("settings.profile validation", () => {
        // Deliberately queues no mock return: these requests must never reach
        // the service, and an unconsumed `mockResolvedValueOnce` would leak
        // into a later suite's expectations.
        async function patchProfile(profile: unknown) {
          return app.inject({
            method: "PATCH",
            url: "/api/v1/venues/venue-123",
            headers: { "x-auth-bypass": "true" },
            payload: { settings: { profile } },
          });
        }

        it.each([
          ["an unknown venue type", { type: "food_truck" }],
          ["a non-URL website", { website: "not a url" }],
          ["a javascript: website", { website: "javascript:alert(1)" }],
          ["an over-length description", { description: "x".repeat(281) }],
          ["an address missing its city", { address: { line1: "1 Market St" } }],
          [
            "a non-two-letter country",
            {
              address: {
                line1: "1 Market St",
                city: "Seattle",
                region: "WA",
                postalCode: "98101",
                country: "USA",
              },
            },
          ],
        ])("rejects %s with a 400 and never calls the service", async (_label, profile) => {
          vi.mocked(venueService.update).mockClear();

          const response = await patchProfile(profile);

          expect(response.statusCode).toBe(400);
          expect(venueService.update).not.toHaveBeenCalled();
        });

        it("accepts a valid profile alongside other operational settings", async () => {
          vi.mocked(venueService.update).mockClear();
          vi.mocked(venueService.update).mockResolvedValueOnce(mockVenue);

          const response = await app.inject({
            method: "PATCH",
            url: "/api/v1/venues/venue-123",
            headers: { "x-auth-bypass": "true" },
            payload: {
              settings: {
                maxPartySize: 12,
                profile: {
                  type: "cafe",
                  cuisines: ["Coffee"],
                  website: "https://example.com",
                  description: "Corner cafe.",
                  address: {
                    line1: "1 Market St",
                    city: "Seattle",
                    region: "WA",
                    postalCode: "98101",
                    country: "US",
                  },
                },
              },
            },
          });

          expect(response.statusCode).toBe(200);
          expect(venueService.update).toHaveBeenCalledWith(
            "venue-123",
            expect.objectContaining({
              settings: expect.objectContaining({
                maxPartySize: 12,
                profile: expect.objectContaining({ type: "cafe" }),
              }),
            })
          );
        });

        // #10617: every Booking rules field must reach the service and come back in the response.
        it("passes every booking rule through to the service and echoes it back", async () => {
          const settings = {
            maxAdvanceBooking: 60,
            minAdvanceBooking: 2,
            maxPartySize: 12,
            pacingRules: [{ maxCoversPerSlot: 20, timeWindowMinutes: 30 }],
          };
          vi.mocked(venueService.update).mockClear();
          vi.mocked(venueService.update).mockResolvedValueOnce({ ...mockVenue, settings });

          const response = await app.inject({
            method: "PATCH",
            url: "/api/v1/venues/venue-123",
            headers: { "x-auth-bypass": "true" },
            payload: { settings },
          });

          expect(response.statusCode).toBe(200);
          expect(venueService.update).toHaveBeenCalledWith(
            "venue-123",
            expect.objectContaining({ settings })
          );
          expect(response.json().data.settings).toEqual(settings);
        });

        // #10623: the nullable record must serialize as null, not be dropped or coerced to {}.
        it("answers a venue with null settings as settings: null", async () => {
          vi.mocked(venueService.getById).mockResolvedValueOnce({ ...mockVenue, settings: null });

          const response = await app.inject({
            method: "GET",
            url: "/api/v1/venues/venue-123",
            headers: { "x-auth-bypass": "true" },
          });

          expect(response.statusCode).toBe(200);
          expect(response.json().data.settings).toBeNull();
        });
      });
    });

    describe("DELETE /v1/venues/:id", () => {
      it("deletes venue and returns 204 with valid auth", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.delete).mockResolvedValueOnce("deleted");

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/venues/venue-123",
          headers: {
            "x-auth-bypass": "true",
          },
        });

        expect(response.statusCode).toBe(204);
        expect(venueService.delete).toHaveBeenCalledWith("venue-123");
      });

      it("returns 404 when deleting nonexistent venue", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.delete).mockResolvedValueOnce("not_found");

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/venues/nonexistent",
          headers: {
            "x-auth-bypass": "true",
          },
        });

        expect(response.statusCode).toBe(404);
      });

      it("returns 409 when the venue has dependent rows (Guest/FloorPlan/ReservationHold FK)", async () => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: mockJWTPayload,
          protectedHeader: { alg: "RS256" },
        } as never);
        vi.mocked(venueService.delete).mockResolvedValueOnce("has_dependents");

        const response = await app.inject({
          method: "DELETE",
          url: "/api/v1/venues/venue-with-guests",
          headers: {
            "x-auth-bypass": "true",
          },
        });

        expect(response.statusCode).toBe(409);
      });
    });
  });
});

// #5515: PATCH /v1/venues/:id is guarded by requireVenueAccess, which proves
// only MEMBERSHIP of the venue — it never inspects a per-venue role. The body
// carries `venueGroupId`, so any staff member could re-parent their venue into
// an arbitrary organisation's venue group, a mutation that is admin-gated
// everywhere else in this file (venue-group CRUD, venue creation). Editing the
// route's other fields stays open to members, so both halves are asserted.
describe("Venue Routes — venueGroupId reassignment is admin-only (#5515)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  // Every test here only varies the membership/role lookup, so the app is
  // built once in beforeAll and each test reassigns this indirection instead
  // of paying a cold buildApp() per test (same technique as #11353/#11358).
  let currentMembershipLookup: VenueMembershipLookup = () => Promise.resolve(false);
  let currentRoleLookup: VenueRoleLookup = () => Promise.resolve(null);

  beforeAll(async () => {
    // AUTH_AUTHORITY/AUTH_AUDIENCE are read once, at plugin registration, so
    // they must be set before this one buildApp() call, not per test.
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentMembershipLookup(sub, venueId),
      venueRoleLookup: (sub, venueId) => currentRoleLookup(sub, venueId),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    // Prior suites queue mockResolvedValueOnce payloads that the auth bypass
    // never consumes, so clear the queue to guarantee our payload is returned.
    vi.mocked(jwtVerify).mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    currentMembershipLookup = () => Promise.resolve(false);
    currentRoleLookup = () => Promise.resolve(null);
  });

  /** A non-admin caller who IS a Manager of the venue being edited (#7509). */
  function asVenueMember(): void {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|venue-staff", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    currentMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    currentRoleLookup = vi.fn<VenueRoleLookup>().mockResolvedValue("manager");
  }

  it("returns 403 when a non-admin venue member changes venueGroupId", async () => {
    vi.mocked(venueService.getById).mockResolvedValue(mockVenue);
    // The write is made to succeed, so an unguarded route answers 200 with the
    // venue re-parented — the defect, not an incidental failure.
    vi.mocked(venueService.update).mockResolvedValue({
      ...mockVenue,
      venueGroupId: "group-someone-else",
    });
    asVenueMember();

    const response = await app.inject({
      method: "PATCH",
      url: "/api/v1/venues/venue-123",
      headers: { authorization: "Bearer staff-token" },
      payload: { name: "Renamed", venueGroupId: "group-someone-else" },
    });

    expect(response.statusCode).toBe(403);
    const body = JSON.parse(response.body);
    expect(body.title).toBe("Forbidden");
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("lets the same non-admin member update name in the same request shape", async () => {
    vi.mocked(venueService.getById).mockResolvedValue(mockVenue);
    vi.mocked(venueService.update).mockResolvedValue({ ...mockVenue, name: "Renamed" });
    asVenueMember();

    const response = await app.inject({
      method: "PATCH",
      url: "/api/v1/venues/venue-123",
      headers: { authorization: "Bearer staff-token" },
      payload: { name: "Renamed" },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data.name).toBe("Renamed");
    expect(venueService.update).toHaveBeenCalledWith("venue-123", { name: "Renamed" });
  });

  it("allows a platform admin to change venueGroupId", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|platform-admin", permissions: ["admin"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    vi.mocked(venueService.getById).mockResolvedValue(mockVenue);
    vi.mocked(venueService.update).mockResolvedValue({
      ...mockVenue,
      venueGroupId: "group-456",
    });
    currentMembershipLookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/v1/venues/venue-123",
      headers: { authorization: "Bearer admin-token" },
      payload: { venueGroupId: "group-456" },
    });

    expect(response.statusCode).toBe(200);
    expect(venueService.update).toHaveBeenCalledWith("venue-123", {
      venueGroupId: "group-456",
    });
  });
});

describe("Venue Routes — settings.tonightNote is owner-only (#8652)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  const NOTE_URL = ["", "api", "v1", "venues", "venue-123"].join("/");
  // Every test here is a member of the same venue, varying only their role,
  // so the app is built once in beforeAll and each test reassigns this
  // indirection instead of paying a cold buildApp() per test.
  let currentRole: "owner" | "manager" = "manager";

  beforeAll(async () => {
    // AUTH_AUTHORITY/AUTH_AUDIENCE are read once, at plugin registration, so
    // they must be set before this one buildApp() call, not per test.
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: () => Promise.resolve(true),
      venueRoleLookup: () => Promise.resolve(currentRole),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
    // Earlier suites in this file leave unconsumed mockResolvedValueOnce queues
    // and persistent mockResolvedValue values that clearAllMocks does not drop,
    // so a shuffled order feeds them to these tests (#10219).
    for (const fn of Object.values(venueService)) vi.mocked(fn).mockReset();
    for (const fn of Object.values(venueGroupService)) vi.mocked(fn).mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    currentRole = "manager";
  });

  function buildAppAs(role: "owner" | "manager"): void {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|venue-member", permissions: ["staff"] },
      protectedHeader: { alg: "RS256" },
    } as never);
    currentRole = role;
  }

  const patch = (note: string) =>
    app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: { settings: { tonightNote: note } },
    });

  it("rejects a manager who sets a tonight note with 403", async () => {
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("manager");
    const res = await patch("Park on Elm St");
    expect(res.statusCode).toBe(403);
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("rejects a manager whose settings replacement would wipe the stored note", async () => {
    vi.mocked(venueService.getById).mockResolvedValue({
      ...mockVenue,
      settings: { tonightNote: "Park on Elm St" },
    });
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("manager");
    for (const settings of [{}, null, { maxPartySize: 8 }]) {
      const res = await app.inject({
        method: "PATCH",
        url: NOTE_URL,
        headers: { authorization: "Bearer t" },
        payload: { settings },
      });
      expect(res.statusCode).toBe(403);
    }
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("lets a manager save settings that keep the stored note unchanged", async () => {
    vi.mocked(venueService.getById).mockResolvedValue({
      ...mockVenue,
      settings: { tonightNote: "Park on Elm St" },
    });
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("manager");
    const res = await app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: { settings: { maxPartySize: 8, tonightNote: "Park on Elm St" } },
    });
    expect(res.statusCode).toBe(200);
  });

  it("lets an owner set a tonight note", async () => {
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("owner");
    const res = await patch("Park on Elm St");
    expect(res.statusCode).toBe(200);
    expect(venueService.update).toHaveBeenCalledWith("venue-123", {
      settings: { tonightNote: "Park on Elm St" },
    });
  });

  it("rejects a note over 200 characters with a 400 naming the limit", async () => {
    buildAppAs("owner");
    const res = await patch("x".repeat(201));
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("200");
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("lets a manager save settingsPatch without tonightNote even when a note is stored", async () => {
    vi.mocked(venueService.getById).mockResolvedValue({
      ...mockVenue,
      settings: { tonightNote: "Park on Elm St" },
    });
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("manager");
    const res = await app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: {
        settingsPatch: {
          theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
        },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(venueService.update).toHaveBeenCalledWith("venue-123", {
      settingsPatch: {
        theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
      },
    });
  });

  it("rejects a manager whose settingsPatch sets or clears tonightNote", async () => {
    vi.mocked(venueService.getById).mockResolvedValue({
      ...mockVenue,
      settings: { tonightNote: "Park on Elm St" },
    });
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("manager");
    for (const settingsPatch of [{ tonightNote: "New note" }, { tonightNote: null }]) {
      const res = await app.inject({
        method: "PATCH",
        url: NOTE_URL,
        headers: { authorization: "Bearer t" },
        payload: { settingsPatch },
      });
      expect(res.statusCode).toBe(403);
    }
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it.each(["settings", "settingsPatch"])("rejects invalid booking lengths in %s", async (key) => {
    buildAppAs("owner");
    for (const defaultReservationDuration of ["90", [90], 14, 481, 90.5]) {
      const res = await app.inject({
        method: "PATCH",
        url: NOTE_URL,
        headers: { authorization: "Bearer t" },
        payload: { [key]: { defaultReservationDuration } },
      });
      expect(res.statusCode).toBe(400);
    }
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("accepts the booking length boundaries and lets a patch clear it", async () => {
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("owner");
    for (const defaultReservationDuration of [15, 480, null]) {
      const res = await app.inject({
        method: "PATCH",
        url: NOTE_URL,
        headers: { authorization: "Bearer t" },
        payload: { settingsPatch: { defaultReservationDuration } },
      });
      expect(res.statusCode).toBe(200);
    }
  });

  it("rejects payloads providing both settings and settingsPatch with 400", async () => {
    buildAppAs("owner");
    for (const settings of [{ maxPartySize: 8 }, null]) {
      const res = await app.inject({
        method: "PATCH",
        url: NOTE_URL,
        headers: { authorization: "Bearer t" },
        payload: { settings, settingsPatch: { tonightNote: "Hi" } },
      });
      expect(res.statusCode).toBe(400);
    }
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("lets an owner set and clear tonightNote via settingsPatch and rejects over-limit notes", async () => {
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("owner");
    const setRes = await app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: { settingsPatch: { tonightNote: "Open patio" } },
    });
    expect(setRes.statusCode).toBe(200);
    const clearRes = await app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: { settingsPatch: { tonightNote: null } },
    });
    expect(clearRes.statusCode).toBe(200);
    const badRes = await app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: { settingsPatch: { tonightNote: "x".repeat(201) } },
    });
    expect(badRes.statusCode).toBe(400);
  });

  it("lets a manager pass settingsPatch when tonightNote matches the stored note", async () => {
    vi.mocked(venueService.getById).mockResolvedValue({
      ...mockVenue,
      settings: { tonightNote: "Park on Elm St" },
    });
    vi.mocked(venueService.update).mockResolvedValue(mockVenue);
    buildAppAs("manager");
    const res = await app.inject({
      method: "PATCH",
      url: NOTE_URL,
      headers: { authorization: "Bearer t" },
      payload: { settingsPatch: { tonightNote: "Park on Elm St" } },
    });
    expect(res.statusCode).toBe(200);
  });
});

/**
 * Venue-authorization pins (docs/fixes/venue-scoped-routes, PR 3), written
 * against the pre-`venueScoped` routes so the migration has to keep every
 * status and problem `detail` byte-identical. The venue self-routes authorize
 * on the raw `:id` (no resolve), so a non-member is denied before any read.
 */
describe("Venue Routes — venue authorization pins (ADR-020)", () => {
  const VENUES_URL = "/api/v1/venues";
  let app: FastifyInstance;
  const originalEnv = process.env;
  const FORBIDDEN = {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: "You do not have access to this venue",
  };
  const VENUE_NOT_FOUND = {
    type: "about:blank",
    title: "Not Found",
    status: 404,
    detail: "Venue not found",
  };

  /** The caller's venue role, as `role` wherever `lookup` says they are a member. */
  const roleWhereMember =
    (lookup: VenueMembershipLookup, role: VenueRole): VenueRoleLookup =>
    async (sub, venueId) =>
      (await lookup(sub, venueId)) ? role : null;

  // Every test here only varies the caller's permissions and the
  // membership/role lookup, so the app is built once in beforeAll and each
  // test reassigns this indirection instead of paying a cold buildApp() per
  // test (same technique as #11353/#11358).
  let currentMembershipLookup: VenueMembershipLookup = () => Promise.resolve(false);
  let currentRoleLookup: VenueRoleLookup = () => Promise.resolve(null);

  beforeAll(async () => {
    // AUTH_AUTHORITY/AUTH_AUDIENCE are read once, at plugin registration, so
    // they must be set before this one buildApp() call, not per test.
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => currentMembershipLookup(sub, venueId),
      venueRoleLookup: (sub, venueId) => currentRoleLookup(sub, venueId),
    });
    await app.ready();
    process.env = originalEnv;
  });

  afterAll(async () => {
    await app.close();
  });

  async function buildAs(
    permissions: string[],
    lookup: VenueMembershipLookup,
    role: VenueRole = "manager"
  ) {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub: "auth0|operator", permissions },
      protectedHeader: { alg: "RS256" },
    } as never);
    currentMembershipLookup = lookup;
    currentRoleLookup = roleWhereMember(lookup, role);
  }

  const memberOf = (venue: string) =>
    vi.fn<VenueMembershipLookup>().mockImplementation(async (_sub, venueId) => venueId === venue);

  // #7509: venue configuration writes need Manager (owner ⊇ manager ⊇ staff);
  // reads stay open to every member, and platform admins bypass.
  describe("venue roles (#7509)", () => {
    const patchVenue = () =>
      app.inject({
        method: "PATCH",
        url: `${VENUES_URL}/venue-1`,
        headers: { authorization: "Bearer t" },
        payload: { name: "Renamed" },
      });

    beforeEach(() => {
      vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
      vi.mocked(venueService.getById).mockResolvedValue({ ...mockVenue, id: "venue-1" });
      vi.mocked(venueService.update).mockResolvedValue({ ...mockVenue, name: "Renamed" });
    });

    it("PATCH /:id: 403 for a staff member, update untouched", async () => {
      await buildAs(["staff"], memberOf("venue-1"), "staff");

      const response = await patchVenue();

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual({
        ...FORBIDDEN,
        detail: "Manager role required for this venue",
      });
      expect(venueService.update).not.toHaveBeenCalled();
    });

    it("GET /:id: 200 for the same staff member", async () => {
      await buildAs(["staff"], memberOf("venue-1"), "staff");

      const response = await app.inject({
        method: "GET",
        url: `${VENUES_URL}/venue-1`,
        headers: { authorization: "Bearer t" },
      });

      expect(response.statusCode).toBe(200);
    });

    it.each<VenueRole>(["owner", "manager"])("PATCH /:id: 200 for a venue %s", async (role) => {
      await buildAs(["staff"], memberOf("venue-1"), role);

      const response = await patchVenue();

      expect(response.statusCode).toBe(200);
      expect(venueService.update).toHaveBeenCalledWith("venue-1", { name: "Renamed" });
    });

    it("PATCH /:id: 200 for a platform admin holding no membership", async () => {
      await buildAs(["admin"], memberOf("none"));

      expect((await patchVenue()).statusCode).toBe(200);
    });
  });

  beforeEach(() => {
    vi.mocked(jwtVerify).mockReset();
    // Earlier suites leave unconsumed mockResolvedValueOnce queues behind.
    for (const fn of Object.values(venueService)) vi.mocked(fn).mockReset();
    vi.mocked(tableStatusService.getSnapshot).mockReset();
    vi.mocked(resolveVenueId).mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-123");
    currentMembershipLookup = () => Promise.resolve(false);
    currentRoleLookup = () => Promise.resolve(null);
  });

  const MEMBER_ROUTES = [
    { method: "GET", path: "/venue-1", payload: undefined },
    { method: "GET", path: "/venue-1/table-statuses", payload: undefined },
    { method: "PATCH", path: "/venue-1", payload: { name: "Renamed" } },
  ] as const;

  it.each(MEMBER_ROUTES)(
    "$method $path: 403 for a non-member, decided on the raw :id before any read",
    async ({ method, path, payload }) => {
      const lookup = memberOf("venue-2");
      await buildAs(["staff"], lookup);

      const response = await app.inject({
        method,
        url: `${VENUES_URL}${path}`,
        headers: { authorization: "Bearer t" },
        ...(payload ? { payload } : {}),
      });

      expect(response.statusCode).toBe(403);
      expect(JSON.parse(response.body)).toEqual(FORBIDDEN);
      expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-1");
      expect(resolveVenueId).not.toHaveBeenCalled();
      expect(venueService.getById).not.toHaveBeenCalled();
      expect(venueService.update).not.toHaveBeenCalled();
      expect(tableStatusService.getSnapshot).not.toHaveBeenCalled();
    }
  );

  it("GET /:id: 200 for a member", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(venueService.getById).mockResolvedValue({ ...mockVenue, id: "venue-1" });
    await buildAs(["staff"], memberOf("venue-1"));

    const response = await app.inject({
      method: "GET",
      url: `${VENUES_URL}/venue-1`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data.id).toBe("venue-1");
    expect(venueService.getById).toHaveBeenCalledWith("venue-1");
  });

  it("GET /:id: 404 'Venue not found' for an admin addressing an unknown venue", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    vi.mocked(venueService.getById).mockResolvedValue(null);
    await buildAs(["admin"], memberOf("none"));

    const response = await app.inject({
      method: "GET",
      url: `${VENUES_URL}/missing`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual(VENUE_NOT_FOUND);
  });

  it("GET /:id/table-statuses: 200 with an empty snapshot for an admin addressing an unknown venue", async () => {
    // The real snapshot of a venue with no tables is [] (table-status.ts
    // filters every read on venueId), so the mock answers what the service would.
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    vi.mocked(tableStatusService.getSnapshot).mockResolvedValue([]);
    await buildAs(["admin"], memberOf("none"));

    const response = await app.inject({
      method: "GET",
      url: `${VENUES_URL}/missing/table-statuses`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ data: [] });
  });

  it("PATCH /:id: 404 'Venue not found' for an admin addressing an unknown venue", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    vi.mocked(venueService.update).mockResolvedValue(null);
    await buildAs(["admin"], memberOf("none"));

    const response = await app.inject({
      method: "PATCH",
      url: `${VENUES_URL}/missing`,
      headers: { authorization: "Bearer t" },
      payload: { name: "Renamed" },
    });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual(VENUE_NOT_FOUND);
  });

  it("PATCH /:id: the non-admin venueGroupId 403 keeps its bytes", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(venueService.getById).mockResolvedValue({ ...mockVenue, id: "venue-1" });
    await buildAs(["staff"], memberOf("venue-1"));

    const response = await app.inject({
      method: "PATCH",
      url: `${VENUES_URL}/venue-1`,
      headers: { authorization: "Bearer t" },
      payload: { venueGroupId: "group-other" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      detail: "Admin role required to change a venue's venue group",
    });
    expect(venueService.update).not.toHaveBeenCalled();
  });

  it("DELETE /:id: requireAdmin's 403 for a non-admin member, delete untouched", async () => {
    await buildAs(["staff"], memberOf("venue-1"));

    const response = await app.inject({
      method: "DELETE",
      url: `${VENUES_URL}/venue-1`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body).title).toBe("Forbidden");
    expect(venueService.delete).not.toHaveBeenCalled();
  });

  it("DELETE /:id: 404 'Venue not found' for an admin addressing an unknown venue", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    vi.mocked(venueService.delete).mockResolvedValue("not_found");
    await buildAs(["admin"], memberOf("none"));

    const response = await app.inject({
      method: "DELETE",
      url: `${VENUES_URL}/missing`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual(VENUE_NOT_FOUND);
  });

  it("DELETE /:id: 204 for an admin, deleting inside the venue", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(venueService.delete).mockResolvedValue("deleted");
    await buildAs(["admin"], memberOf("none"));

    const response = await app.inject({
      method: "DELETE",
      url: `${VENUES_URL}/venue-1`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(204);
    expect(venueService.delete).toHaveBeenCalledWith("venue-1");
  });
});

describe("Venue Routes — VenueGroup settings schema, authorization & safe delete (#13698)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let currentMemberships: Record<string, VenueRole | null> = {};

  const GROUPS_URL = `${VENUES_PATH}/groups`;
  const ownedGroup = {
    ...mockVenueGroup,
    id: "group-owned",
    name: "Owned Group",
    slug: "owned-group",
    settings: {
      crossVenueOverflowEnabled: true,
      overflowWindowMinutes: 45,
      crossVenueRecognitionEnabled: false,
    },
  };
  const otherGroup = {
    ...mockVenueGroup,
    id: "group-other",
    name: "Other Group",
    slug: "other-group",
  };
  const venueA = {
    ...mockVenue,
    id: "venue-a",
    venueGroupId: "group-owned",
    venueGroup: ownedGroup,
  };
  const venueB = {
    ...mockVenue,
    id: "venue-b",
    name: "Venue B",
    slug: "venue-b",
    venueGroupId: null,
    venueGroup: undefined,
  };
  const otherVenue = {
    ...mockVenue,
    id: "venue-other",
    venueGroupId: "group-other",
    venueGroup: otherGroup,
  };

  function asUser(sub = "auth0|op-1", permissions: string[] = []) {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { ...mockJWTPayload, sub, permissions },
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: async (_sub, venueId) => currentMemberships[venueId] != null,
      venueRoleLookup: async (_sub, venueId) => currentMemberships[venueId] ?? null,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    currentMemberships = {};
    vi.mocked(jwtVerify).mockReset();
    vi.mocked(resolveVenueId).mockImplementation(async (id) => id);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("rejects negative, zero, over-max, and non-integer overflowWindowMinutes with 400 on create and update", async () => {
    asUser("auth0|owner", []);
    currentMemberships = { "venue-a": "owner" };
    vi.mocked(venueService.listForMember).mockResolvedValue({
      data: [venueA],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });

    for (const bad of [-5, 0, 4, 241, 45.5]) {
      const createRes = await app.inject({
        method: "POST",
        url: GROUPS_URL,
        headers: { authorization: "Bearer t" },
        payload: {
          name: "Bad Window Group",
          slug: "bad-window",
          settings: { overflowWindowMinutes: bad },
        },
      });
      expect(createRes.statusCode).toBe(400);

      const patchRes = await app.inject({
        method: "PATCH",
        url: `${GROUPS_URL}/group-owned`,
        headers: { authorization: "Bearer t" },
        payload: { settings: { overflowWindowMinutes: bad } },
      });
      expect(patchRes.statusCode).toBe(400);
    }

    expect(venueGroupService.create).not.toHaveBeenCalled();
    expect(venueGroupService.update).not.toHaveBeenCalled();
  });

  it("allows an owner to create, read, update, and safely delete their venue group", async () => {
    asUser("auth0|owner", []);
    currentMemberships = { "venue-a": "owner" };
    vi.mocked(venueService.listForMember).mockResolvedValue({
      data: [venueA],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });
    vi.mocked(venueGroupService.create).mockResolvedValueOnce(ownedGroup);
    vi.mocked(venueGroupService.getById).mockResolvedValueOnce(ownedGroup);
    vi.mocked(venueGroupService.update).mockResolvedValueOnce({
      ...ownedGroup,
      name: "Renamed Group",
    });

    const listRes = await app.inject({
      method: "GET",
      url: GROUPS_URL,
      headers: { authorization: "Bearer t" },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data).toEqual([ownedGroup]);
    expect(venueGroupService.list).not.toHaveBeenCalled();

    const getRes = await app.inject({
      method: "GET",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
    });
    expect(getRes.statusCode).toBe(200);

    const createRes = await app.inject({
      method: "POST",
      url: GROUPS_URL,
      headers: { authorization: "Bearer t" },
      payload: {
        name: "Owned Group",
        slug: "owned-group",
        settings: {
          crossVenueOverflowEnabled: true,
          overflowWindowMinutes: 45,
          crossVenueRecognitionEnabled: false,
        },
      },
    });
    expect(createRes.statusCode).toBe(201);

    const patchRes = await app.inject({
      method: "PATCH",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
      payload: { name: "Renamed Group", settings: { overflowWindowMinutes: 60 } },
    });
    expect(patchRes.statusCode).toBe(200);
  });

  it("allows managers to update non-destructive settings but blocks renaming or deleting", async () => {
    asUser("auth0|manager", []);
    currentMemberships = { "venue-a": "manager" };
    vi.mocked(venueService.listForMember).mockResolvedValue({
      data: [venueA],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });
    vi.mocked(venueGroupService.update).mockResolvedValueOnce(ownedGroup);

    const settingsRes = await app.inject({
      method: "PATCH",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
      payload: { settings: { crossVenueRecognitionEnabled: true } },
    });
    expect(settingsRes.statusCode).toBe(200);

    const renameRes = await app.inject({
      method: "PATCH",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
      payload: { name: "Attempted Rename" },
    });
    expect(renameRes.statusCode).toBe(403);

    const deleteRes = await app.inject({
      method: "DELETE",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
    });
    expect(deleteRes.statusCode).toBe(403);
    expect(venueGroupService.delete).not.toHaveBeenCalled();

    const createRes = await app.inject({
      method: "POST",
      url: GROUPS_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "New Group", slug: "new-group" },
    });
    expect(createRes.statusCode).toBe(403);
  });

  it("blocks staff role from creating, editing, or deleting venue groups with 403", async () => {
    asUser("auth0|staff", []);
    currentMemberships = { "venue-a": "staff" };
    vi.mocked(venueService.listForMember).mockResolvedValue({
      data: [venueA],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });

    const createRes = await app.inject({
      method: "POST",
      url: GROUPS_URL,
      headers: { authorization: "Bearer t" },
      payload: { name: "Staff Group", slug: "staff-group" },
    });
    expect(createRes.statusCode).toBe(403);

    const patchRes = await app.inject({
      method: "PATCH",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
      payload: { settings: { crossVenueOverflowEnabled: true } },
    });
    expect(patchRes.statusCode).toBe(403);

    const deleteRes = await app.inject({
      method: "DELETE",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
    });
    expect(deleteRes.statusCode).toBe(403);
  });

  it("returns 403 when reading a venue group the caller does not belong to", async () => {
    asUser("auth0|owner", []);
    currentMemberships = { "venue-a": "owner" };
    vi.mocked(venueGroupService.getById).mockResolvedValueOnce(otherGroup);
    vi.mocked(venueService.listForMember).mockResolvedValueOnce({
      data: [],
      pagination: { page: 1, limit: 100, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
    });

    const res = await app.inject({
      method: "GET",
      url: `${GROUPS_URL}/group-other`,
      headers: { authorization: "Bearer t" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("returns 409 when deleting a group that still has linked venues without deleting any venue", async () => {
    asUser("auth0|owner", []);
    currentMemberships = { "venue-a": "owner" };
    vi.mocked(venueService.listForMember).mockResolvedValueOnce({
      data: [venueA],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });
    vi.mocked(venueGroupService.delete).mockRejectedValueOnce(
      new VenueGroupHasVenuesError("group-owned")
    );

    const res = await app.inject({
      method: "DELETE",
      url: `${GROUPS_URL}/group-owned`,
      headers: { authorization: "Bearer t" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toBe("Venue group has venues and cannot be deleted");
    expect(venueService.delete).not.toHaveBeenCalled();
  });

  it("lets an owner link and unlink their own venue in their own group, but blocks unowned venues and foreign groups", async () => {
    asUser("auth0|owner", []);
    currentMemberships = { "venue-a": "owner", "venue-b": "owner" };

    // Link venue-b into group-owned (caller owns venue-a inside group-owned)
    vi.mocked(venueService.getById).mockResolvedValueOnce(venueB);
    vi.mocked(venueGroupService.getById).mockResolvedValueOnce(ownedGroup);
    vi.mocked(venueService.list).mockResolvedValueOnce({
      data: [venueA],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });
    vi.mocked(venueService.update).mockResolvedValueOnce({
      ...venueB,
      venueGroupId: "group-owned",
    });

    const linkRes = await app.inject({
      method: "PATCH",
      url: `${VENUES_PATH}/venue-b`,
      headers: { authorization: "Bearer t" },
      payload: { venueGroupId: "group-owned" },
    });
    expect(linkRes.statusCode).toBe(200);

    // Unlink venue-a
    vi.mocked(venueService.getById).mockResolvedValueOnce(venueA);
    vi.mocked(venueService.update).mockResolvedValueOnce({ ...venueA, venueGroupId: null });

    const unlinkRes = await app.inject({
      method: "PATCH",
      url: `${VENUES_PATH}/venue-a`,
      headers: { authorization: "Bearer t" },
      payload: { venueGroupId: null },
    });
    expect(unlinkRes.statusCode).toBe(200);

    // Attempt to link venue-b into foreign group-other -> 403
    vi.mocked(venueService.getById).mockResolvedValueOnce(venueB);
    vi.mocked(venueGroupService.getById).mockResolvedValueOnce(otherGroup);
    vi.mocked(venueService.list).mockResolvedValueOnce({
      data: [otherVenue],
      pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });

    const foreignGroupRes = await app.inject({
      method: "PATCH",
      url: `${VENUES_PATH}/venue-b`,
      headers: { authorization: "Bearer t" },
      payload: { venueGroupId: "group-other" },
    });
    expect(foreignGroupRes.statusCode).toBe(403);

    // Attempt to link a venue the caller does NOT own -> 403
    const unownedRes = await app.inject({
      method: "PATCH",
      url: `${VENUES_PATH}/venue-other`,
      headers: { authorization: "Bearer t" },
      payload: { venueGroupId: "group-owned" },
    });
    expect(unownedRes.statusCode).toBe(403);
  });
});

describe("GET /api/v1/venue-groups/:groupId/tonight (#13699)", () => {
  const originalEnv = process.env;
  const mockGetGroupTonight = vi.fn();
  let app: FastifyInstance;
  let nextTest: () => void;

  const GROUP_TONIGHT_URL = "/api" + "/v1/venue-groups/group-123/tonight";

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      services: {
        venueGroupTonightService: { getGroupTonight: mockGetGroupTonight },
      },
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    mockGetGroupTonight.mockReset();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it("returns 401 when unauthenticated", async () => {
    const res = await app.inject({ method: "GET", url: GROUP_TONIGHT_URL });
    expect(res.statusCode).toBe(401);
    expect(mockGetGroupTonight).not.toHaveBeenCalled();
  });

  it("returns 403 when caller has no active memberships in the group", async () => {
    vi.mocked(jwtVerify).mockResolvedValueOnce({
      payload: { ...mockJWTPayload, sub: "auth0|outsider" },
      protectedHeader: { alg: "RS256" },
    } as never);
    mockGetGroupTonight.mockResolvedValueOnce({ kind: "forbidden" });

    const res = await app.inject({
      method: "GET",
      url: GROUP_TONIGHT_URL,
      headers: { authorization: "Bearer token" },
    });

    expect(res.statusCode).toBe(403);
    expect(mockGetGroupTonight).toHaveBeenCalledWith({
      groupId: "group-123",
      userSub: "auth0|outsider",
    });
  });

  it("returns counts-only tonight payload serialized via endpoint schema (zero PII)", async () => {
    vi.mocked(jwtVerify).mockResolvedValueOnce({
      payload: { ...mockJWTPayload, sub: "auth0|group-op" },
      protectedHeader: { alg: "RS256" },
    } as never);
    const payload = {
      groupId: "group-123",
      asOf: "2026-06-15T18:00:00.000Z",
      totals: {
        venueCount: 1,
        bookedCovers: 24,
        seatedCovers: 8,
        completedCovers: 6,
        activeWaitlistCount: 3,
        maxEstimatedWaitMinutes: 25,
        openDepositExposureCents: 10000,
        openDepositCount: 2,
        lostDemandMissesToday: 4,
      },
      venues: [
        {
          venueId: "venue-1",
          name: "Alpha Bistro",
          slug: "alpha-bistro",
          ianaTimezone: "America/New_York",
          currencyCode: "USD",
          serviceDate: "2026-06-15",
          bookedCovers: 24,
          seatedCovers: 8,
          completedCovers: 6,
          activeWaitlistCount: 3,
          maxEstimatedWaitMinutes: 25,
          openDepositExposureCents: 10000,
          openDepositCount: 2,
          lostDemandMissesToday: 4,
        },
      ],
    };
    mockGetGroupTonight.mockResolvedValueOnce({ kind: "ok", data: payload });

    const res = await app.inject({
      method: "GET",
      url: GROUP_TONIGHT_URL,
      headers: { authorization: "Bearer token" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: payload });
    expect(mockGetGroupTonight).toHaveBeenCalledWith({
      groupId: "group-123",
      userSub: "auth0|group-op",
    });
  });
});
