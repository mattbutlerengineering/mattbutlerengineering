import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { createMockJWTPayload } from "../test/mocks.js";
import { delegatingLookup } from "../test/delegating-lookup.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/current-service-day.js", () => ({ currentServiceDay: vi.fn() }));

vi.mock("../services/end-of-service-summary.js", () => ({
  endOfServiceSummaryService: {
    getSummary: vi.fn(),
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

import { endOfServiceSummaryService } from "../services/end-of-service-summary.js";
import { currentServiceDay } from "../services/current-service-day.js";
import { jwtVerify } from "jose";

const URL_BASE = "/api/v1/reservations/metrics/end-of-service";

const summary = {
  date: "2026-06-19",
  venueId: "venue-abc",
  covers: 9,
  tableTurns: 3,
  noShows: 1,
  turnedAway: null,
};

describe("GET /api/v1/reservations/metrics/end-of-service", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  let nextTest: () => void;
  // A platform admin never reaches the membership lookup (ADR-020), so a test
  // that passes none gets one that fails loudly if it is ever consulted.
  const unexpectedLookup: VenueMembershipLookup = async () => {
    throw new Error("the venue membership lookup was not expected to run");
  };
  let currentLookup: VenueMembershipLookup = unexpectedLookup;

  // One app for the file. Its membership lookup is a delegate to the current
  // test's own lookup (set by signInAs, reset in beforeEach), and
  // perTestClientIp gives each test its own rate-limit bucket, so nothing
  // carries over between tests.
  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: delegatingLookup(() => currentLookup),
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  function signInAs(permissions: string[], lookup: VenueMembershipLookup = unexpectedLookup) {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ sub: "auth0|operator", permissions }),
      protectedHeader: { alg: "RS256" },
    } as never);
    currentLookup = lookup;
  }

  beforeEach(() => {
    nextTest();
    currentLookup = unexpectedLookup;
    vi.mocked(endOfServiceSummaryService.getSummary).mockResolvedValue(summary);
    vi.mocked(currentServiceDay).mockResolvedValue("2026-06-19");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when not authenticated", async () => {
    signInAs(["staff"], vi.fn<VenueMembershipLookup>().mockResolvedValue(true));
    const response = await app.inject({ method: "GET", url: `${URL_BASE}?venueId=venue-abc` });
    expect(response.statusCode).toBe(401);
  });

  it("returns the counts for a member of the venue", async () => {
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    signInAs(["staff"], lookup);

    const response = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=venue-abc&date=2026-06-19`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ data: summary });
    expect(lookup).toHaveBeenCalledWith("auth0|operator", "venue-abc");
    expect(endOfServiceSummaryService.getSummary).toHaveBeenCalledWith({
      venueId: "venue-abc",
      date: "2026-06-19",
    });
    expect(currentServiceDay).not.toHaveBeenCalled();
  });

  it("defaults the date to the service day that is running (#14387)", async () => {
    signInAs(["staff"], vi.fn<VenueMembershipLookup>().mockResolvedValue(true));

    await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=venue-abc`,
      headers: { authorization: "Bearer t" },
    });

    expect(currentServiceDay).toHaveBeenCalledWith("venue-abc", expect.any(Date));
    expect(endOfServiceSummaryService.getSummary).toHaveBeenCalledWith({
      venueId: "venue-abc",
      date: "2026-06-19",
    });
  });

  it("returns 403 for a non-member and never reads the summary", async () => {
    signInAs(["staff"], vi.fn<VenueMembershipLookup>().mockResolvedValue(false));

    const response = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=venue-abc&date=2026-06-19`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(403);
    expect(endOfServiceSummaryService.getSummary).not.toHaveBeenCalled();
  });

  it("returns 400 for a date that is not a real calendar day", async () => {
    signInAs(["admin"]);

    const response = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=venue-abc&date=2026-02-31`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(400);
    expect(endOfServiceSummaryService.getSummary).not.toHaveBeenCalled();
  });

  it("returns 400 when the date has the wrong format", async () => {
    signInAs(["admin"]);

    const response = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=venue-abc&date=06-19-2026`,
      headers: { authorization: "Bearer t" },
    });

    expect(response.statusCode).toBe(400);
  });
});
