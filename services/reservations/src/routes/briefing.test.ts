import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import type { BriefingStatus } from "@mbe/types";
import type { DomainServices } from "../services/domain-services.js";
import { createMockReservation, createMockJWTPayload } from "../test/mocks.js";

// Domain services are injected via buildApp({ services }) (issue #6772), so the
// migrated briefing route needs no vi.mock of its service module.
const briefingService = {
  getBriefing: vi.fn(),
} as unknown as DomainServices["briefingService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const BRIEFING_URL = "/api/v1/briefing";

const mockReservation = createMockReservation({ venueId: "venue-abc" });

// Destructure to exclude PII fields (guestEmail, guestPhone) that the briefing service omits
const { guestEmail: _email, guestPhone: _phone, ...mockReservationBase } = mockReservation;

const mockBriefingEntry = {
  ...mockReservationBase,
  // The briefing service only ever returns PENDING or CONFIRMED rows.
  status: mockReservationBase.status as BriefingStatus,
  guest: {
    id: "guest-1",
    name: "Jane Doe",
    visitCount: 5,
    lastVisit: "2026-06-01",
    dietaryRestrictions: ["gluten-free"],
    notes: "VIP guest",
    staffNotes: [{ text: "Prefers window seat", createdBy: "staff-1", createdAt: "2026-01-01" }],
    tags: ["VIP"],
    communicationPreference: "both" as const,
  },
};

describe("GET /api/v1/briefing", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  // Platform admin skips the venue-membership lookup (ADR-020); these suites test wiring, not venue authz.
  const mockJWTPayload = createMockJWTPayload({ permissions: ["admin"] });

  // One app per describe: the briefing service is an injected mock cleared per
  // test, and the global rate-limit bucket is rotated per test (perTestClientIp).
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { briefingService } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: mockJWTPayload,
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it("returns 401 when not authenticated", async () => {
    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`,
    });

    expect(response.statusCode).toBe(401);
  });

  it("returns 400 when date param is missing", async () => {
    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?venueId=venue-abc`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 400 when venueId param is missing", async () => {
    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns enriched reservations with guest data", async () => {
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([mockBriefingEntry]);

    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].id).toBe(mockReservation.id);
    expect(body.data[0].guest).toBeDefined();
    expect(body.data[0].guest.visitCount).toBe(5);
    expect(body.data[0].guest.dietaryRestrictions).toContain("gluten-free");
  });

  it("does not expose guestEmail or guestPhone in briefing response (PII)", async () => {
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([mockBriefingEntry]);

    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data[0]).not.toHaveProperty("guestEmail");
    expect(body.data[0]).not.toHaveProperty("guestPhone");
  });

  it("passes date and venueId to briefing service", async () => {
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([]);

    await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(briefingService.getBriefing).toHaveBeenCalledWith({
      date: "2026-06-19",
      venueId: "venue-abc",
    });
  });

  it("returns empty data array when no reservations", async () => {
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([]);

    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data).toEqual([]);
  });
});

/** Exactly the keys `services/briefing.ts` maps for one reservation (table included). */
const mapperShapedEntry = {
  id: "res-9",
  date: "2026-06-19T00:00:00.000Z",
  startTime: "2026-06-19T18:00:00.000Z",
  endTime: "2026-06-19T20:00:00.000Z",
  partySize: 4,
  status: "CONFIRMED" as const,
  notes: "Birthday",
  cancellationReason: null,
  cancellationNote: null,
  guestName: "Jane Doe",
  guestId: "guest-1",
  userId: null,
  occasion: "BIRTHDAY" as const,
  seatingPreference: "WINDOW" as const,
  tableId: "table-1",
  table: {
    id: "table-1",
    name: "T1",
    tableNumber: "1",
    capacity: 4,
    minCovers: 2,
    maxCovers: 6,
    location: "patio",
    isActive: true,
    priority: 1,
    status: "AVAILABLE" as const,
    venueId: "venue-abc",
    floorPlanId: "fp-1",
    shapeMetadata: {
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      rotation: 90,
      shape: "circle",
      color: "#fff",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  venueId: "venue-abc",
  createdAt: "2026-01-25T00:00:00.000Z",
  updatedAt: "2026-01-26T00:00:00.000Z",
  guest: {
    id: "guest-1",
    name: "Jane Doe",
    visitCount: 5,
    lastVisit: "2026-06-01T00:00:00.000Z",
    dietaryRestrictions: ["gluten-free"],
    notes: "VIP guest",
    staffNotes: [
      { text: "Prefers window seat", createdBy: "staff-1", createdAt: "2026-01-01T00:00:00.000Z" },
    ],
    tags: ["VIP"],
    communicationPreference: "both",
  },
};

describe("GET /api/v1/briefing — wire contract (#9657 pins)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { briefingService } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ permissions: ["admin"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterEach(() => vi.clearAllMocks());

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  const get = (query: string, headers: Record<string, string> = { authorization: "Bearer t" }) =>
    app.inject({ method: "GET", url: `${BRIEFING_URL}?${query}`, headers });

  it("answers every mapped key, the full table and the guest, and nothing else", async () => {
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([mapperShapedEntry] as never);

    const response = await get("date=2026-06-19&venueId=venue-abc");

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.json()).toEqual({ data: [mapperShapedEntry] });
    expect(Object.keys(response.json<{ data: object[] }>().data[0]!).sort()).toEqual(
      Object.keys(mapperShapedEntry).sort()
    );
  });

  it("answers an entry without a table or guest, nulls kept", async () => {
    const bare = { ...mapperShapedEntry, table: undefined, guest: null, guestId: null };
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([bare] as never);

    const response = await get("date=2026-06-19&venueId=venue-abc");

    const [entry] = response.json<{ data: Record<string, unknown>[] }>().data;
    expect(entry).not.toHaveProperty("table");
    expect(entry!.guest).toBeNull();
    expect(entry!.guestId).toBeNull();
  });

  it("answers the guest's empty staffNotes and null lists as sent", async () => {
    const guest = {
      ...mapperShapedEntry.guest,
      staffNotes: [],
      tags: null,
      dietaryRestrictions: null,
    };
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([
      { ...mapperShapedEntry, guest },
    ] as never);

    const response = await get("date=2026-06-19&venueId=venue-abc");

    expect(response.json<{ data: { guest: unknown }[] }>().data[0]!.guest).toEqual(guest);
  });

  it("never sends guest contact fields even if a service row carried them (allowlist)", async () => {
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([
      { ...mapperShapedEntry, guestEmail: "j@x.com", guestPhone: "555" },
    ] as never);

    const response = await get("date=2026-06-19&venueId=venue-abc");

    const [entry] = response.json<{ data: Record<string, unknown>[] }>().data;
    expect(entry).not.toHaveProperty("guestEmail");
    expect(entry).not.toHaveProperty("guestPhone");
  });

  it("answers 400 without reaching the service for a missing, empty or malformed date", async () => {
    for (const query of ["venueId=venue-abc", "date=&venueId=venue-abc", "date=nope&venueId=v"]) {
      const response = await get(query);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ status: 400 });
    }
    expect(briefingService.getBriefing).not.toHaveBeenCalled();
  });

  it("answers 401 with a problem body and no token", async () => {
    const response = await get("date=2026-06-19&venueId=venue-abc", {});

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ type: "about:blank", status: 401 });
  });
});

/**
 * Venue-authorization gap tests (docs/fixes/venue-scoped-routes, PR 2), pinned
 * against the pre-`venueScoped` route so the migration has to keep every status
 * and problem `detail` byte-identical.
 */
describe("GET /api/v1/briefing — venue authorization (ADR-020)", () => {
  let app: FastifyInstance;
  let activeLookup: VenueMembershipLookup = async () => false;
  const originalEnv = process.env;
  const URL = `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
      services: { briefingService },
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
      payload: createMockJWTPayload({ sub: "auth0|operator", permissions }),
      protectedHeader: { alg: "RS256" },
    } as never);
  }

  afterEach(() => {
    activeLookup = async () => false;
    vi.clearAllMocks();
  });

  it("returns 403 with requireVenueAccess's body for a non-member", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "GET",
      url: URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      detail: "You do not have access to this venue",
    });
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-abc");
    expect(briefingService.getBriefing).not.toHaveBeenCalled();
  });

  it("returns 200 for a member of the venue", async () => {
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-abc");
    await buildAs(["staff"], lookup);
    vi.mocked(briefingService.getBriefing).mockResolvedValueOnce([]);

    const response = await app.inject({
      method: "GET",
      url: URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ data: [] });
    expect(briefingService.getBriefing).toHaveBeenCalledWith({
      date: "2026-06-19",
      venueId: "venue-abc",
    });
  });

  it("answers an admin who sends an empty venueId with today's exact 400 detail", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["admin"], lookup);

    const response = await app.inject({
      method: "GET",
      url: `${BRIEFING_URL}?date=2026-06-19&venueId=`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Bad Request",
      status: 400,
      detail: "venueId query parameter is required",
    });
    expect(briefingService.getBriefing).not.toHaveBeenCalled();
  });
});
