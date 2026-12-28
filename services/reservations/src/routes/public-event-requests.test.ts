import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";
import type { NotificationDispatcher } from "../notifications/index.js";

const venueService = {
  list: vi.fn(),
  getById: vi.fn(),
  getBySlug: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
} as unknown as DomainServices["venueService"];
const eventRequestService = {
  create: vi.fn(),
} as unknown as DomainServices["eventRequestService"];
const notificationPort = {
  sendClosureEmail: vi.fn(),
} as unknown as NotificationDispatcher;

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// Slug resolution goes through the SECURITY DEFINER lookup (ADR-026 §3.3 item 3);
// "unknown-venue" is the one slug that does not resolve.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn(async (_kind: string, slug: string) =>
    slug === "unknown-venue" ? null : "venue-1"
  ),
}));

import { resetRateLimitState } from "../middleware/public-rate-limit.js";

const mockVenue = {
  id: "venue-1",
  venueGroupId: null,
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  operatingHours: null,
  settings: { maxPartySize: 10, ownerNotificationEmail: "owner@example.com" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const validPayload = {
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: "+15550001111",
  partySize: 24,
  requestedDate: "2099-03-14",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: "Long table by the window",
};

describe("POST /public/v1/venues/:slug/event-requests", () => {
  let app: FastifyInstance;
  const url = "/public/v1/venues/the-oak-table/event-requests";

  beforeAll(async () => {
    app = await buildApp({
      logger: false,
      services: { venueService, eventRequestService },
      notificationPort,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimitState();
    vi.mocked(venueService.getById).mockResolvedValue(mockVenue);
    vi.mocked(eventRequestService.create).mockResolvedValue({
      request: { id: "evr-1", status: "NEW" },
      created: true,
    } as never);
    vi.mocked(notificationPort.sendClosureEmail).mockResolvedValue(undefined);
  });

  // 05:00 UTC on 15 March is still 14 March at the Los Angeles venue.
  it.each([
    ["2099-03-13", 422],
    ["2099-03-14", 201],
  ])("judges %s against the venue's own today", async (requestedDate, statusCode) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-03-15T05:00:00.000Z"));
    try {
      const res = await app.inject({
        method: "POST",
        url,
        payload: { ...validPayload, requestedDate },
      });

      expect(res.statusCode).toBe(statusCode);
      expect(eventRequestService.create).toHaveBeenCalledTimes(statusCode === 201 ? 1 : 0);
      if (statusCode === 422) {
        expect(JSON.parse(res.body).errors).toHaveProperty("requestedDate");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("emails the owner once for a new request", async () => {
    await app.inject({ method: "POST", url, payload: validPayload });

    expect(notificationPort.sendClosureEmail).toHaveBeenCalledTimes(1);
    expect(notificationPort.sendClosureEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "owner@example.com" })
    );
  });

  it("does not email again for a deduped double-submit", async () => {
    vi.mocked(eventRequestService.create).mockResolvedValue({
      request: { id: "evr-1", status: "NEW" },
      created: false,
    } as never);

    const res = await app.inject({ method: "POST", url, payload: validPayload });

    expect(res.statusCode).toBe(201);
    expect(notificationPort.sendClosureEmail).not.toHaveBeenCalled();
  });

  it("still returns 201 when the notification fails", async () => {
    vi.mocked(notificationPort.sendClosureEmail).mockRejectedValue(new Error("resend down"));

    const res = await app.inject({ method: "POST", url, payload: validPayload });

    expect(res.statusCode).toBe(201);
  });

  it("returns 201 and stores a NEW request scoped to the slug's venue", async () => {
    const res = await app.inject({ method: "POST", url, payload: validPayload });

    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body)).toEqual({ data: { id: "evr-1", status: "NEW" } });
    expect(eventRequestService.create).toHaveBeenCalledTimes(1);
    expect(eventRequestService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        venueId: "venue-1",
        guestEmail: "ada@example.com",
        partySize: 24,
        requestedDate: "2099-03-14",
      })
    );
  });

  it("ignores a client-supplied venueId", async () => {
    await app.inject({
      method: "POST",
      url,
      payload: { ...validPayload, venueId: "venue-evil" },
    });

    expect(eventRequestService.create).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1" })
    );
  });

  it("returns 404 and stores nothing for an unknown slug", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/public/v1/venues/unknown-venue/event-requests",
      payload: validPayload,
    });

    expect(res.statusCode).toBe(404);
    expect(eventRequestService.create).not.toHaveBeenCalled();
  });

  it("returns 422 when the party does not exceed the venue maximum", async () => {
    const res = await app.inject({
      method: "POST",
      url,
      payload: { ...validPayload, partySize: 10 },
    });

    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).errors).toHaveProperty("partySize");
    expect(eventRequestService.create).not.toHaveBeenCalled();
  });

  it("falls back to a maximum of 8 when the venue sets none", async () => {
    vi.mocked(venueService.getById).mockResolvedValue({ ...mockVenue, settings: null });

    const small = await app.inject({
      method: "POST",
      url,
      payload: { ...validPayload, partySize: 8 },
    });
    const large = await app.inject({
      method: "POST",
      url,
      payload: { ...validPayload, partySize: 9 },
    });

    expect(small.statusCode).toBe(422);
    expect(large.statusCode).toBe(201);
  });

  it.each([
    ["missing", undefined],
    ["invalid", "not-an-email"],
  ])("returns 422 with a field error for a %s email", async (_label, guestEmail) => {
    const res = await app.inject({
      method: "POST",
      url,
      payload: { ...validPayload, guestEmail },
    });

    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).errors).toHaveProperty("guestEmail");
    expect(eventRequestService.create).not.toHaveBeenCalled();
  });

  it("answers a double-submit with one stored row", async () => {
    // The service dedupes: the second call finds the first row and reports created: false.
    vi.mocked(eventRequestService.create)
      .mockResolvedValueOnce({ request: { id: "evr-1", status: "NEW" }, created: true } as never)
      .mockResolvedValueOnce({ request: { id: "evr-1", status: "NEW" }, created: false } as never);

    const first = await app.inject({ method: "POST", url, payload: validPayload });
    const second = await app.inject({ method: "POST", url, payload: validPayload });

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(JSON.parse(second.body).data.id).toBe(JSON.parse(first.body).data.id);
  });

  it("returns 429 once the per-IP limit is exceeded", async () => {
    let last = 0;
    for (let i = 0; i < 31; i += 1) {
      const res = await app.inject({ method: "POST", url, payload: validPayload });
      last = res.statusCode;
    }
    expect(last).toBe(429);
  });
});
