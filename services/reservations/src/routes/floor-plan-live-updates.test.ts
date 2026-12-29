import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { ReservationEventEmitter } from "../services/events.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

vi.mock("../services/floor-plan-proposal.js", () => ({
  floorPlanProposalService: { propose: vi.fn() },
}));

import { floorPlanProposalService } from "../services/floor-plan-proposal.js";

const table = { id: "table-1", name: "T1", venueId: "venue-1" };
const section = { id: "sec-1", floorPlanId: "plan-1", name: "Patio" };
const plan = { id: "plan-1", name: "Main", venueId: "venue-1" };

const tableService = {
  getById: vi.fn(),
  listVenueIdsByIds: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
};
const floorPlanService = {
  getById: vi.fn(),
  create: vi.fn(),
  clone: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  setActive: vi.fn(),
  bulkUpdateTablePositions: vi.fn(),
  assignTableToFloorPlan: vi.fn(),
  removeTableFromFloorPlan: vi.fn(),
};

const floorPlanSectionService = {
  create: vi.fn(),
  update: vi.fn(),
  reorder: vi.fn(),
  delete: vi.fn(),
  assignTables: vi.fn(),
};

const TABLES = "/api/v1/tables";
const PLANS = "/api/v1/floor-plans";
const SECTIONS = "/api/v1/floor-plan-sections";
const shapeMetadata = { x: 1, y: 2, width: 80, height: 80, shape: "rectangle" };
const positions = { floorPlanId: "plan-1", positions: [{ tableId: "table-1", shapeMetadata }] };
const rows = {
  rows: [{ op: "remove", tableId: "table-1", baseUpdatedAt: "2026-05-01T00:00:00.000Z" }],
};

type Method = "POST" | "PUT" | "PATCH" | "DELETE";
type Write = [what: string, method: Method, url: string, body?: object];

const WRITES: Write[] = [
  ["a new table", "POST", TABLES, { venueId: "venue-1", name: "T1", capacity: 4 }],
  ["a renamed table", "PATCH", `${TABLES}/table-1`, { name: "T9" }],
  ["a deleted table", "DELETE", `${TABLES}/table-1`],
  ["a new plan", "POST", PLANS, { venueId: "venue-1", name: "Main", layoutJson: {} }],
  ["a copied plan", "POST", `${PLANS}/plan-1/clone`],
  ["a renamed plan", "PATCH", `${PLANS}/plan-1`, { name: "Patio" }],
  ["another active plan", "POST", `${PLANS}/plan-1/activate`],
  ["a deleted plan", "DELETE", `${PLANS}/plan-1`],
  ["moved tables", "POST", `${PLANS}/tables/positions`, positions],
  ["a table put on a plan", "POST", `${PLANS}/tables/table-1/assign`, { floorPlanId: "plan-1" }],
  ["a table taken off a plan", "POST", `${PLANS}/tables/table-1/remove`],
  ["an applied proposal", "POST", `${PLANS}/plan-1/proposal`, rows],
  [
    "a new section",
    "POST",
    `${SECTIONS}?venueId=venue-1`,
    { floorPlanId: "plan-1", name: "Patio" },
  ],
  ["a renamed section", "PATCH", `${SECTIONS}/sec-1?venueId=venue-1`, { name: "Patio" }],
  [
    "reordered sections",
    "PUT",
    `${SECTIONS}/order?venueId=venue-1`,
    { floorPlanId: "plan-1", ids: ["sec-1"] },
  ],
  ["a deleted section", "DELETE", `${SECTIONS}/sec-1?venueId=venue-1`],
  ["a section's tables", "PUT", `${SECTIONS}/sec-1/tables?venueId=venue-1`, { tableIds: [] }],
];

describe("live updates for table and floor plan writes (#14886)", () => {
  let app: FastifyInstance;
  let nextTest: () => void;
  const originalEnv = process.env;
  const events = new ReservationEventEmitter();
  const announce = vi.spyOn(events, "emitFloorPlanChanged").mockReturnValue(undefined);

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      reservationEvents: events,
      services: { tableService, floorPlanService, floorPlanSectionService } as never,
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    tableService.getById.mockResolvedValue(table);
    tableService.listVenueIdsByIds.mockResolvedValue([table]);
    tableService.create.mockResolvedValue(table);
    tableService.update.mockResolvedValue(table);
    tableService.delete.mockResolvedValue(true);
    floorPlanService.getById.mockResolvedValue(plan);
    floorPlanSectionService.create.mockResolvedValue(section);
    floorPlanSectionService.update.mockResolvedValue(section);
    floorPlanSectionService.reorder.mockResolvedValue([section]);
    floorPlanSectionService.delete.mockResolvedValue(true);
    floorPlanSectionService.assignTables.mockResolvedValue([]);
    floorPlanService.create.mockResolvedValue(plan);
    floorPlanService.clone.mockResolvedValue(plan);
    floorPlanService.update.mockResolvedValue(plan);
    floorPlanService.delete.mockResolvedValue("deleted");
    floorPlanService.setActive.mockResolvedValue(plan);
    floorPlanService.bulkUpdateTablePositions.mockResolvedValue([table]);
    floorPlanService.assignTableToFloorPlan.mockResolvedValue(table);
    floorPlanService.removeTableFromFloorPlan.mockResolvedValue(table);
    vi.mocked(floorPlanProposalService.propose).mockResolvedValue({
      kind: "ok",
      applied: [],
      blocked: [],
    } as never);
  });

  afterEach(() => {
    announce.mockClear();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  const send = (method: Method, url: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: { "x-auth-bypass": "true" },
      ...(payload ? { payload } : {}),
    });

  it.each(WRITES)("tells other screens about %s", async (_what, method, url, body) => {
    const response = await send(method, url, body);
    expect(response.statusCode, response.body).toBeLessThan(300);
    expect(announce.mock.calls).toEqual([["venue-1"]]);
  });

  it("tells other screens to reread closures when a plan goes with its sections (#14959)", async () => {
    const closures = vi.spyOn(events, "emitAvailabilityChanged");
    await send("PATCH", `${PLANS}/plan-1`, { name: "Patio" });
    expect(closures).not.toHaveBeenCalled();
    await send("DELETE", `${PLANS}/plan-1`);
    expect(closures.mock.calls).toEqual([["venue-1"]]);
  });

  it("says nothing when a write is refused or finds nothing", async () => {
    tableService.update.mockResolvedValue(null);
    tableService.delete.mockResolvedValue(false);
    floorPlanService.delete.mockResolvedValue("active");
    expect((await send("PATCH", `${TABLES}/table-1`, { name: "T9" })).statusCode).toBe(404);
    expect((await send("DELETE", `${TABLES}/table-1`)).statusCode).toBe(404);
    expect((await send("DELETE", `${PLANS}/plan-1`)).statusCode).toBe(409);
    expect(announce).not.toHaveBeenCalled();
  });

  it("says nothing when a proposal is only checked", async () => {
    const response = await send("POST", `${PLANS}/plan-1/proposal`, { ...rows, dryRun: true });
    expect(response.statusCode, response.body).toBe(200);
    expect(announce).not.toHaveBeenCalled();
  });
});
