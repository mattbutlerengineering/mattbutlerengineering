import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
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

/**
 * Venue-authorization gap tests (docs/fixes/venue-scoped-routes, PR 2), pinned
 * against the pre-`venueScoped` route so the migration has to keep every status
 * and problem `detail` byte-identical.
 */
describe("GET /api/v1/briefing — venue authorization (ADR-020)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  const URL = `${BRIEFING_URL}?date=2026-06-19&venueId=venue-abc`;

  async function buildAs(permissions: string[], lookup: VenueMembershipLookup) {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator", permissions }),
      protectedHeader: { alg: "RS256" },
    } as never);
    app = await buildApp({
      logger: false,
      venueMembershipLookup: lookup,
      services: { briefingService },
    });
    await app.ready();
  }

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
    process.env = originalEnv;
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
