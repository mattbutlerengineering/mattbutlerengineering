import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";

const venueService = {
  getBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];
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

const URL = "/public/v1/venues/the-oak-table/floor-plan-peek";

const planTable = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: "Table for Dana Guest",
  capacity: 4,
  location: "staff-only: broken chair",
  isActive: true,
  features: ["window"],
  shapeMetadata: { x: 1, y: 2, width: 3, height: 4, rotation: 0, shape: "rectangle" },
  ...extra,
});

describe("GET /public/v1/venues/:slug/floor-plan-peek", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false, services: { venueService, floorPlanService } });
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
    vi.mocked(venueService.getBySlug).mockResolvedValue({
      id: "venue_1",
      slug: "the-oak-table",
      settings: { profile: { showFloorPlan: true } },
    } as never);
    vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValue({
      id: "plan_1",
      tables: [planTable("t1"), planTable("t2", { isActive: false })],
    } as never);
  });

  it("returns layout only for active tables when the venue opted in", async () => {
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({
      enabled: true,
      tables: [{ shape: "rectangle", x: 1, y: 2, width: 3, height: 4, rotation: 0 }],
    });
    expect(res.body).not.toContain("Dana");
    expect(res.body).not.toContain("staff-only");
  });

  it("sends no layout and never reads the plan when the venue has not opted in", async () => {
    vi.mocked(venueService.getBySlug).mockResolvedValue({
      id: "venue_1",
      slug: "the-oak-table",
      settings: { profile: {} },
    } as never);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.json().data).toEqual({ enabled: false, tables: [] });
    expect(floorPlanService.getActiveByVenueId).not.toHaveBeenCalled();
  });

  it("omits the section when opted in but there is no floor plan", async () => {
    vi.mocked(floorPlanService.getActiveByVenueId).mockResolvedValue(null as never);
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.json().data).toEqual({ enabled: true, tables: [] });
  });

  it("looks the plan up by the resolved venue id only", async () => {
    await app.inject({ method: "GET", url: URL });
    expect(floorPlanService.getActiveByVenueId).toHaveBeenCalledWith("venue_1");
  });
});
