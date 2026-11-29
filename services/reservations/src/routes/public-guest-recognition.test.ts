import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

// Domain services are injected via buildApp({ services }) (issue #6771), so the
// migrated public routes need no vi.mock of their service modules.
const venueService = {
  list: vi.fn(),
  getById: vi.fn(),
  getBySlug: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
} as unknown as DomainServices["venueService"];

vi.mock("../services/guest-recognition.js", () => ({
  recognizeGuest: vi.fn(),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// ADR-026 §3.3 item 3 / #5369 PR 8: see public-venues.test.ts's identical
// comment for why this is mocked rather than hitting real `$queryRaw`.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

import { recognizeGuest } from "../services/guest-recognition.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { GuestRecognitionSchema } from "@mbe/types/schemas";

const mockVenue = {
  id: "venue-123",
  venueGroupId: "group-1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("GET /public/v1/venues/:slug/guests/recognize", () => {
  let app: FastifyInstance;

  // One app for the file: the venue service is an injected mock cleared per
  // test, and perTestClientIp gives each test its own client address, so the
  // route's 10 req/min bucket (and the global one) starts empty every test.
  let nextTest: () => void;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { venueService } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    nextTest();
    process.env.AUTH_BYPASS_IN_TESTS = "true";
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  it("never discloses a known guest to an unauthenticated caller", async () => {
    // Typing an email must not reveal whether that person is a guest here, their first name or
    // how often they visit: the caller has not proved they own the address.
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(recognizeGuest).mockResolvedValueOnce({
      recognized: true,
      firstName: "Jane",
      visitCount: 7,
      hasPreferences: true,
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize?email=jane@example.com",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      recognized: false,
      firstName: null,
      visitCount: 0,
      hasPreferences: false,
    });
    expect(recognizeGuest).not.toHaveBeenCalled();
  });

  it("returns { recognized: false } for unknown email (not 404)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(recognizeGuest).mockResolvedValueOnce({
      recognized: false,
      firstName: null,
      visitCount: 0,
      hasPreferences: false,
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize?email=nobody@example.com",
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.recognized).toBe(false);
    expect(body.data.firstName).toBeNull();
  });

  it("returns 404 for invalid venue slug", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/no-such-venue/guests/recognize?email=test@example.com",
    });

    expect(response.statusCode).toBe(404);
  });

  it("returns an RFC 7807 problem-details body for a 404 (ADR-008)", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/no-such-venue/guests/recognize?email=test@example.com",
    });

    const body = response.json();
    expect(body).toMatchObject({
      type: expect.any(String),
      title: expect.any(String),
      status: 404,
    });
    expect(body.detail).toContain("no-such-venue");
    expect(body).not.toHaveProperty("success");
  });

  it("returns 400 when email query param is missing", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize",
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns an RFC 7807 problem-details body for a 400 (ADR-008)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize",
    });

    // The querystring schema marks `email` required, so ajv rejects the
    // request before the handler's own `if (!email)` check ever runs — the
    // body below comes from the service's shared error handler, not the
    // route's createProblemDetails call. Assert shape + a meaningful detail
    // rather than the route's exact literal string.
    const body = response.json();
    expect(body).toMatchObject({
      type: expect.any(String),
      title: expect.any(String),
      status: 400,
    });
    expect(body.detail).toContain("email");
    expect(body).not.toHaveProperty("success");
  });

  it("does not require authentication", async () => {
    delete process.env.AUTH_BYPASS_IN_TESTS;

    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(recognizeGuest).mockResolvedValueOnce({
      recognized: false,
      firstName: null,
      visitCount: 0,
      hasPreferences: false,
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize?email=test@example.com",
    });

    // Should NOT be 401
    expect(response.statusCode).not.toBe(401);
    expect(response.statusCode).toBe(200);
  });

  it("never exposes sensitive guest data in response", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(recognizeGuest).mockResolvedValueOnce({
      recognized: true,
      firstName: "Jane",
      visitCount: 7,
      hasPreferences: true,
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize?email=jane@example.com",
    });

    const body = response.json();
    expect(body.data).not.toHaveProperty("id");
    expect(body.data).not.toHaveProperty("email");
    expect(body.data).not.toHaveProperty("phone");
    expect(body.data).not.toHaveProperty("notes");
    expect(body.data).not.toHaveProperty("lifetimeSpend");
    expect(body.data).not.toHaveProperty("tags");
    expect(body.data).not.toHaveProperty("venueId");
    // lastVisit is a precise, unauthenticated-disclosable date the booking
    // widget never reads — dropped from the public response entirely.
    expect(body.data).not.toHaveProperty("lastVisit");
  });

  it("has rate limiting configured at 10 req/min", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue);
    vi.mocked(recognizeGuest).mockResolvedValue({
      recognized: false,
      firstName: null,
      visitCount: 0,
      hasPreferences: false,
    });

    // Send 11 requests — the 11th should be rate-limited
    const responses = [];
    for (let i = 0; i < 11; i++) {
      const response = await app.inject({
        method: "GET",
        url: "/public/v1/venues/the-oak-table/guests/recognize?email=test@example.com",
      });
      responses.push(response);
    }

    // First 10 should succeed
    for (let i = 0; i < 10; i++) {
      const response = responses[i];
      if (!response) throw new Error(`expected response at index ${i}`);
      expect(response.statusCode).toBe(200);
    }
    // 11th should be rate limited (429)
    const eleventh = responses[10];
    if (!eleventh) throw new Error("expected an 11th response");
    expect(eleventh.statusCode).toBe(429);
  });

  it("contract: live response validates against the shared GuestRecognition Zod schema", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValueOnce(mockVenue);
    vi.mocked(recognizeGuest).mockResolvedValueOnce({
      recognized: true,
      firstName: "Jane",
      visitCount: 7,
      hasPreferences: false,
    });

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/venues/the-oak-table/guests/recognize?email=jane@example.com",
    });

    const body = response.json() as { data: unknown };
    const result = GuestRecognitionSchema.safeParse(body.data);
    expect(result.success).toBe(true);
  });
});
