import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";

const venueService = {
  getBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];
const availabilityService = {
  getDayAvailability: vi.fn(),
} as unknown as DomainServices["availabilityService"];
const floorPlanService = {
  getActiveByVenueId: vi.fn(),
} as unknown as DomainServices["floorPlanService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));
vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

import { resetRateLimitState } from "../middleware/public-rate-limit.js";
import { resolveVenueId } from "../services/resolve-venue.js";

const mockVenue = {
  id: "venue_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  settings: {},
  guestTableChoice: true,
};

const SLOT = "2026-06-15T19:00:00.000Z";
const URL = `/public/v1/venues/the-oak-table/table-map?date=2026-06-15&time=${SLOT}&partySize=2`;

const shape = { x: 1, y: 2, width: 3, height: 4, shape: "rectangle" as const };
const planTable = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Table ${id}`,
  tableNumber: "9",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  location: "staff-only: broken chair",
  isActive: true,
  priority: 3,
  status: "OCCUPIED",
  venueId: "venue_1",
  floorPlanId: "plan_1",
  features: ["window"],
  shapeMetadata: shape,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});

describe("GET /public/v1/venues/:slug/table-map", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { venueService, availabilityService, floorPlanService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimitState();
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    vi.mocked(venueService.getBySlug).mockResolvedValue(mockVenue as never);
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValue({
      slots: [
        {
          time: SLOT,
          available: true,
          tables: [{ id: "t1", name: "Table t1", capacity: 4, minCovers: 1, maxCovers: 4 }],
        },
      ],
    });
    vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValue({
      id: "plan_1",
      venueId: "venue_1",
      name: "Main",
      isActive: true,
      layoutJson: { secret: "layout" },
      tables: [
        planTable("t1", { upgradeFeeCents: 2500, minimumSpendCents: 15000, maxCovers: 6 }),
        planTable("t2", { features: [], maxCovers: null }),
        planTable("t3", { isActive: false }),
      ],
    } as never);
  });

  it("shows no upgrade fee in a currency we do not charge (#15104)", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue({
      ...mockVenue,
      currencyCode: "KWD",
    } as never);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.json().data.tables[0]).toMatchObject({ id: "t1", upgradeFeeCents: null });
  });

  it("returns only the allowed fields, flagging tables free for the slot", async () => {
    const res = await app.inject({ method: "GET", url: URL });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      data: {
        enabled: true,
        tables: [
          {
            id: "t1",
            name: "Table t1",
            shapeMetadata: shape,
            capacity: 4,
            maxCovers: 6,
            features: ["window"],
            upgradeFeeCents: 2500,
            minimumSpendCents: 15000,
            available: true,
          },
          {
            id: "t2",
            name: "Table t2",
            shapeMetadata: shape,
            capacity: 4,
            maxCovers: 4,
            features: [],
            upgradeFeeCents: null,
            minimumSpendCents: null,
            available: false,
          },
        ],
      },
    });
    expect(res.body).not.toContain("staff-only");
    expect(res.body).not.toContain("layout");
  });

  it("asks the slot engine about this venue, day and party", async () => {
    await app.inject({ method: "GET", url: URL });
    expect(availabilityService.getDayAvailability).toHaveBeenCalledWith(
      "venue_1",
      "2026-06-15",
      2,
      undefined,
      expect.anything()
    );
  });

  it("marks every table unavailable when the slot is not offered", async () => {
    vi.mocked(availabilityService.getDayAvailability).mockResolvedValue({
      slots: [{ time: SLOT, available: false, tables: [] }],
    });
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.json().data.tables.every((t: { available: boolean }) => !t.available)).toBe(true);
  });

  it("returns empty tables when the venue has no active floor plan", async () => {
    vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { enabled: true, tables: [] } });
  });

  it("returns enabled false and no tables when the venue has not turned guest table choice on", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue({
      ...mockVenue,
      guestTableChoice: false,
    } as never);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { enabled: false, tables: [] } });
    expect(floorPlanService.getActiveByVenueId).not.toHaveBeenCalled();
    expect(availabilityService.getDayAvailability).not.toHaveBeenCalled();
  });

  it("treats a venue with no flag stored as off", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue({
      ...mockVenue,
      guestTableChoice: undefined,
    } as never);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.json()).toEqual({ data: { enabled: false, tables: [] } });
  });

  it("404s an unknown slug", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.statusCode).toBe(404);
  });

  it.each([
    ["partySize 0", `date=2026-06-15&time=${SLOT}&partySize=0`],
    ["partySize 101", `date=2026-06-15&time=${SLOT}&partySize=101`],
    ["bad date", `date=June&time=${SLOT}&partySize=2`],
    ["bad time", "date=2026-06-15&time=noon&partySize=2"],
    ["missing time", "date=2026-06-15&partySize=2"],
  ])("400s %s", async (_name, query) => {
    const res = await app.inject({
      method: "GET",
      url: `/public/v1/venues/the-oak-table/table-map?${query}`,
    });
    expect(res.statusCode).toBe(400);
  });

  // #12657-class defect: this route's own party size ceiling (MAX_PARTY_SIZE)
  // drifted below the venue-configurable ceiling of 100 (largestParty.max,
  // apps/hospitality/src/components/availability/booking-rules.ts), so a
  // guest previewing tables for the largest size a venue allows online got a
  // 400 the booking routes themselves never raise.
  it("accepts partySize 100, the venue's own online-booking ceiling", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/public/v1/venues/the-oak-table/table-map?date=2026-06-15&time=${SLOT}&partySize=100`,
    });
    expect(res.statusCode).toBe(200);
  });

  it("rejects an impossible calendar date instead of silently rolling it over", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/public/v1/venues/the-oak-table/table-map?date=2026-02-31&time=${SLOT}&partySize=2`,
    });
    expect(res.statusCode).toBe(400);
    expect(availabilityService.getDayAvailability).not.toHaveBeenCalled();
  });

  it("applies the per-IP public rate limit", async () => {
    let last = 200;
    for (let i = 0; i < 40; i++) {
      last = (await app.inject({ method: "GET", url: URL })).statusCode;
    }
    expect(last).toBe(429);
  });
});
