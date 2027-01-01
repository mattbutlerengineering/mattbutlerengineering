import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { createMockJWTPayload } from "../test/mocks.js";

vi.mock("../services/current-service-day.js", () => ({ currentServiceDay: vi.fn() }));

vi.mock("../services/booking-metrics.js", () => ({
  bookingMetricsService: {
    getDailyBookingMetrics: vi.fn(),
    getJobQueueHealth: vi.fn(),
  },
}));

// Mock all other services required by buildApp
vi.mock("../services/reservation.js", () => ({
  reservationService: {
    list: vi.fn(),
    listByUserId: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    createWithConflictCheck: vi.fn(),
    createWalkIn: vi.fn(),
    update: vi.fn(),
    updateWithConflictCheck: vi.fn(),
    cancel: vi.fn(),
  },
}));

vi.mock("../services/table.js", () => ({
  tableService: {
    list: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateStatus: vi.fn(),
    delete: vi.fn(),
  },
}));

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

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { bookingMetricsService } from "../services/booking-metrics.js";
import { currentServiceDay } from "../services/current-service-day.js";
import { jwtVerify } from "jose";

const METRICS_URL = "/api/v1/reservations/metrics/daily";

const mockMetrics = {
  date: "2026-06-19",
  venueId: "venue-abc",
  reservations: { pending: 2, confirmed: 5, cancelled: 1, completed: 3, noShow: 1 },
  deposits: { held: 4, applied: 2, refunded: 1, forfeited: 0 },
  events: {
    byKind: {
      created: 6,
      status_changed: 3,
      cancelled: 1,
      no_show: 1,
      moved: 0,
      updated: 2,
      deposit_transition: 4,
      transition_rejected: 2,
      guest_signal: 0,
    },
    rejectedTransitions: 2,
  },
  steps: { "date-party": 9, "time-slot": 6, "guest-details": 4, payment: 1, confirmation: 3 },
  bySource: {
    direct: 4,
    embed: 1,
    qr: 0,
    waitlist_backfill: 0,
    win_back: 0,
    regulars_club: 0,
    event_proposal: 0,
    group_overflow: 0,
    guest_agent: 2,
    post_visit: 0,
    staff: 3,
    unspecified: 1,
  },
};

/** Keys that must never appear anywhere in the metrics response, at any depth. */
const FORBIDDEN_PII_KEYS = [
  "guestName",
  "guestEmail",
  "guestPhone",
  "guestId",
  "id",
  "reservationId",
  "actorId",
  "stripeCustomerId",
  "stripePaymentIntentId",
];

/**
 * Recursively walks an arbitrary JSON value and returns the dotted path of
 * the first forbidden key found, or null if none are present at any depth.
 */
function findForbiddenKey(value: unknown, forbidden: string[], path = "$"): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findForbiddenKey(value[i], forbidden, `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (forbidden.includes(key)) return `${path}.${key}`;
      const hit = findForbiddenKey(nested, forbidden, `${path}.${key}`);
      if (hit) return hit;
    }
  }
  return null;
}

describe("GET /api/v1/reservations/metrics/daily", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  // Platform admin skips the venue-membership lookup (ADR-020); these suites test wiring, not venue authz.
  const mockJWTPayload = createMockJWTPayload({ permissions: ["admin"] });

  // One app per describe: the database is a shared mock cleared per test, and
  // the global rate-limit bucket is rotated per test (perTestClientIp).
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false });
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
      url: `${METRICS_URL}?venueId=venue-abc`,
    });

    expect(response.statusCode).toBe(401);
  });

  it("returns 400 problem-details when venueId param is missing", async () => {
    const response = await app.inject({
      method: "GET",
      url: METRICS_URL,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body).toMatchObject({
      status: 400,
      title: expect.any(String),
      detail: expect.any(String),
    });
  });

  it("returns 400 when date param has an invalid format", async () => {
    const response = await app.inject({
      method: "GET",
      url: `${METRICS_URL}?venueId=venue-abc&date=06-19-2026`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("defaults to the service day that is running, not the calendar or UTC date (#14387)", async () => {
    vi.mocked(bookingMetricsService.getDailyBookingMetrics).mockResolvedValueOnce(mockMetrics);
    // Stands in for a venue-local "today" that disagrees with the UTC date -
    // the route must pass this through verbatim, never compute its own UTC date.
    vi.mocked(currentServiceDay).mockResolvedValueOnce("2026-06-19");

    await app.inject({
      method: "GET",
      url: `${METRICS_URL}?venueId=venue-abc`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(currentServiceDay).toHaveBeenCalledWith("venue-abc", expect.any(Date));
    expect(bookingMetricsService.getDailyBookingMetrics).toHaveBeenCalledWith({
      date: "2026-06-19",
      venueId: "venue-abc",
    });
  });

  it("passes an explicit date param through to the service", async () => {
    vi.mocked(bookingMetricsService.getDailyBookingMetrics).mockResolvedValueOnce(mockMetrics);

    await app.inject({
      method: "GET",
      url: `${METRICS_URL}?venueId=venue-abc&date=2026-06-19`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(bookingMetricsService.getDailyBookingMetrics).toHaveBeenCalledWith({
      date: "2026-06-19",
      venueId: "venue-abc",
    });
  });

  it("returns the aggregated counts from the service", async () => {
    vi.mocked(bookingMetricsService.getDailyBookingMetrics).mockResolvedValueOnce(mockMetrics);

    const response = await app.inject({
      method: "GET",
      url: `${METRICS_URL}?venueId=venue-abc&date=2026-06-19`,
      headers: { authorization: "Bearer valid-token" },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data).toEqual(mockMetrics);
    expect(body.data.events.rejectedTransitions).toBe(2);
    expect(Object.keys(body.data.events.byKind)).toEqual(Object.keys(mockMetrics.events.byKind));
  });

  it("never exposes PII fields anywhere in the response body", async () => {
    vi.mocked(bookingMetricsService.getDailyBookingMetrics).mockResolvedValueOnce(mockMetrics);

    const response = await app.inject({
      method: "GET",
      url: `${METRICS_URL}?venueId=venue-abc&date=2026-06-19`,
      headers: { authorization: "Bearer valid-token" },
    });

    const raw = response.body;
    for (const forbidden of ["guestName", "guestEmail", "guestPhone", "reservationId", '"id":']) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it("recursively guards against PII keys anywhere in the response body, at any depth", async () => {
    vi.mocked(bookingMetricsService.getDailyBookingMetrics).mockResolvedValueOnce(mockMetrics);

    const response = await app.inject({
      method: "GET",
      url: `${METRICS_URL}?venueId=venue-abc&date=2026-06-19`,
      headers: { authorization: "Bearer valid-token" },
    });

    const body = JSON.parse(response.body);
    expect(findForbiddenKey(body, FORBIDDEN_PII_KEYS)).toBeNull();
  });
});

/**
 * Venue-authorization gap tests (docs/fixes/venue-scoped-routes, PR 2), pinned
 * against the pre-`venueScoped` route so the migration has to keep every status
 * and problem `detail` byte-identical.
 */
describe("GET /api/v1/reservations/metrics/daily — venue authorization (ADR-020)", () => {
  let app: FastifyInstance;
  let activeLookup: VenueMembershipLookup = async () => false;
  const originalEnv = process.env;
  const URL = `${METRICS_URL}?venueId=venue-abc&date=2026-06-19`;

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
    expect(bookingMetricsService.getDailyBookingMetrics).not.toHaveBeenCalled();
  });

  it("returns 200 for a member of the venue", async () => {
    const lookup = vi
      .fn<VenueMembershipLookup>()
      .mockImplementation(async (_sub, venueId) => venueId === "venue-abc");
    await buildAs(["staff"], lookup);
    vi.mocked(bookingMetricsService.getDailyBookingMetrics).mockResolvedValueOnce(mockMetrics);

    const response = await app.inject({
      method: "GET",
      url: URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data).toEqual(mockMetrics);
  });

  it("returns 403 for a non-member who omits venueId, without a membership lookup", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    await buildAs(["staff"], lookup);

    const response = await app.inject({
      method: "GET",
      url: METRICS_URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("answers an admin who omits venueId with today's exact 400 detail", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    await buildAs(["admin"], lookup);

    const response = await app.inject({
      method: "GET",
      url: METRICS_URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({
      type: "about:blank",
      title: "Bad Request",
      status: 400,
      detail: "venueId query parameter is required",
    });
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/reservations/metrics/jobs (#13681)", () => {
  const JOBS_URL = "/api/v1/reservations/metrics/jobs";
  let app: FastifyInstance;
  let activeLookup: VenueMembershipLookup = async () => false;
  const originalEnv = process.env;
  let nextTest: () => void;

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
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    activeLookup = async (_sub, venueId) => venueId === "venue-abc";
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator", permissions: ["staff"] }),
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

  it("returns 401 when unauthenticated", async () => {
    const response = await app.inject({
      method: "GET",
      url: `${JOBS_URL}?venueId=venue-abc`,
    });

    expect(response.statusCode).toBe(401);
  });

  it("returns 403 for a non-member", async () => {
    activeLookup = async () => false;

    const response = await app.inject({
      method: "GET",
      url: `${JOBS_URL}?venueId=venue-abc`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(bookingMetricsService.getJobQueueHealth).not.toHaveBeenCalled();
  });

  it("returns 400 when an admin omits venueId", async () => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|admin", permissions: ["admin"] }),
      protectedHeader: { alg: "RS256" },
    } as never);

    const response = await app.inject({
      method: "GET",
      url: JOBS_URL,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns zeroed counts on an empty queue table with no errors", async () => {
    vi.mocked(bookingMetricsService.getJobQueueHealth).mockResolvedValueOnce({
      venueId: "venue-abc",
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
    });

    const response = await app.inject({
      method: "GET",
      url: `${JOBS_URL}?venueId=venue-abc`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(bookingMetricsService.getJobQueueHealth).toHaveBeenCalledWith({ venueId: "venue-abc" });
    expect(JSON.parse(response.body)).toEqual({
      data: {
        venueId: "venue-abc",
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      },
    });
  });

  it("strips any unexpected payload/PII keys via strict response schema", async () => {
    vi.mocked(bookingMetricsService.getJobQueueHealth).mockResolvedValueOnce({
      venueId: "venue-abc",
      pending: 3,
      processing: 1,
      completed: 10,
      failed: 2,
      cancelled: 0,
      payload: { guestEmail: "secret@example.com" },
      lastError: "boom",
      jobKey: "booking-reminder:res_1",
      guestName: "Jane Doe",
      reservationId: "res_1",
    } as never);

    const response = await app.inject({
      method: "GET",
      url: `${JOBS_URL}?venueId=venue-abc`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body).toEqual({
      data: {
        venueId: "venue-abc",
        pending: 3,
        processing: 1,
        completed: 10,
        failed: 2,
        cancelled: 0,
      },
    });
    expect(
      findForbiddenKey(body, [...FORBIDDEN_PII_KEYS, "payload", "lastError", "jobKey", "lockedBy"])
    ).toBeNull();
  });
});
