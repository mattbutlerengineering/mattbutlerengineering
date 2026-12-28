import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";
import { buildApp } from "../app.js";
import { DuplicateGuestFeedbackError, generateFeedbackToken } from "../services/guest-feedback.js";
import { generateManageToken } from "../services/manage-token.js";
import { generateUnsubscribeToken } from "../services/post-visit-notifier.js";

const guestFeedbackService = {
  getContext: vi.fn(),
  submit: vi.fn(),
} as unknown as DomainServices["guestFeedbackService"];
const getContext = vi.mocked(guestFeedbackService.getContext);
const submit = vi.mocked(guestFeedbackService.submit);

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

import { resolveVenueId } from "../services/resolve-venue.js";

const CONTEXT = {
  venueName: "Bistro",
  venueSlug: "bistro",
  visitDate: "2026-12-01",
  submitted: false,
};

describe("/public/v1/feedback/:token", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    app = await buildApp({ logger: false, services: { guestFeedbackService } });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  afterAll(async () => {
    await app.close();
  });

  const url = (token: string) => `/public/v1/feedback/${token}`;

  it("GET returns the safe context for a valid token", async () => {
    getContext.mockResolvedValue(CONTEXT);
    const res = await app.inject({ method: "GET", url: url(generateFeedbackToken("res_1")) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: CONTEXT });
    expect(resolveVenueId).toHaveBeenCalledWith("reservation", "res_1");
    expect(getContext).toHaveBeenCalledWith("venue-1", "res_1");
  });

  it.each([
    ["tampered", () => generateFeedbackToken("res_1").slice(0, -4) + "AAAA"],
    ["garbage", () => "not-a-token"],
    ["unsubscribe token", () => generateUnsubscribeToken("guest_1")],
  ])("GET rejects a %s with 401 Problem Details", async (_name, make) => {
    const res = await app.inject({ method: "GET", url: url(make()) });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ status: 401 });
    expect(getContext).not.toHaveBeenCalled();
  });

  it("GET never accepts a manage token (too long for the path param, 414)", async () => {
    const res = await app.inject({
      method: "GET",
      url: url(generateManageToken("res_1", "a@b.co")),
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(getContext).not.toHaveBeenCalled();
  });

  it("GET rejects an expired token with 401", async () => {
    const old = generateFeedbackToken("res_1", Date.now() - 40 * 24 * 60 * 60 * 1000);
    const res = await app.inject({ method: "GET", url: url(old) });
    expect(res.statusCode).toBe(401);
  });

  it("GET answers 404 when the reservation cannot be found", async () => {
    vi.mocked(resolveVenueId).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: url(generateFeedbackToken("res_1")) });
    expect(res.statusCode).toBe(404);
  });

  it("GET never leaks guest PII", async () => {
    getContext.mockResolvedValue(CONTEXT);
    const res = await app.inject({ method: "GET", url: url(generateFeedbackToken("res_1")) });
    expect(res.body).not.toMatch(/email|phone|notes|guest/i);
  });

  it("POST creates feedback (201)", async () => {
    submit.mockResolvedValue("created");
    const res = await app.inject({
      method: "POST",
      url: url(generateFeedbackToken("res_1")),
      payload: { rating: 5, tags: ["food"], comment: "great" },
    });
    expect(res.statusCode).toBe(201);
    expect(submit).toHaveBeenCalledWith("venue-1", "res_1", {
      rating: 5,
      tags: ["food"],
      comment: "great",
    });
  });

  it("POST answers 409 on a duplicate submission", async () => {
    submit.mockRejectedValue(new DuplicateGuestFeedbackError());
    const res = await app.inject({
      method: "POST",
      url: url(generateFeedbackToken("res_1")),
      payload: { rating: 5 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ status: 409 });
  });

  it.each([{ rating: 0 }, { rating: 6 }, { rating: 3, comment: "x".repeat(2001) }])(
    "POST rejects invalid body %#",
    async (payload) => {
      const res = await app.inject({
        method: "POST",
        url: url(generateFeedbackToken("res_1")),
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(submit).not.toHaveBeenCalled();
    }
  );

  it("POST rejects a wrong-purpose token with 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: url(generateUnsubscribeToken("guest_1")),
      payload: { rating: 5 },
    });
    expect(res.statusCode).toBe(401);
    expect(submit).not.toHaveBeenCalled();
  });

  it("POST answers 404 when the service reports not_found", async () => {
    submit.mockResolvedValue("not_found");
    const res = await app.inject({
      method: "POST",
      url: url(generateFeedbackToken("res_1")),
      payload: { rating: 5 },
    });
    expect(res.statusCode).toBe(404);
  });
});
