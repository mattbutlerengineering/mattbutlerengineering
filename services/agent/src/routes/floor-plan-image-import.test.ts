import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";

const trackGenSpend = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../services/gen-spend-ceiling.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  trackGenSpend,
}));

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COST_MICRO_USD,
  importFloorPlanImage,
  type VisionClient,
} from "./floor-plan-image-import.js";
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from "./floor-plan-image-fixtures.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

const PLAN = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  layoutJson: { width: 800, height: 600, gridSize: 20 },
  tables: [],
};

function mockApi() {
  return {
    floorPlans: {
      getById: vi.fn().mockResolvedValue(PLAN),
      propose: vi.fn().mockResolvedValue({ applied: [], blocked: [] }),
    },
    floorPlanSections: { list: vi.fn().mockResolvedValue([]) },
    tables: { list: vi.fn().mockResolvedValue({ data: [], pagination: { totalPages: 1 } }) },
  };
}

const USAGE = { inputTokens: 1_500, outputTokens: 300 };

function fakeVision(overrides: Partial<Awaited<ReturnType<VisionClient["readTables"]>>> = {}) {
  const readTables = vi.fn().mockResolvedValue({
    tables: [{ name: "A1", seats: 4, shape: "circle" }, { seats: 2 }],
    usage: USAGE,
    ...overrides,
  });
  return { readTables } satisfies VisionClient;
}

function run(
  vision: VisionClient,
  api = mockApi(),
  image: { bytes: Uint8Array; mediaType: string } = {
    bytes: PNG_BYTES,
    mediaType: "image/png",
  }
) {
  return importFloorPlanImage({
    log,
    api: api as never,
    vision,
    userId: "u1",
    scope: { venueId: "v1", floorPlanId: "fp1" },
    ...image,
  });
}

beforeEach(() => vi.clearAllMocks());

describe("importFloorPlanImage", () => {
  it("turns the tables read from the image into a proposal through the shared path", async () => {
    const api = mockApi();
    const result = await run(fakeVision(), api);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.proposal.rows).toHaveLength(2);
    expect(result.proposal.rows[0]).toMatchObject({ op: "add", name: "A1", seats: 4 });
    expect(api.floorPlans.propose).toHaveBeenCalledWith(
      "fp1",
      expect.objectContaining({ dryRun: true })
    );
  });

  it("never writes: the only api write-ish call is the dry run", async () => {
    const api = mockApi();
    await run(fakeVision(), api);
    expect(api.floorPlans.propose).toHaveBeenCalledTimes(1);
  });

  it("refuses a type other than PNG, JPEG or WebP before any model call", async () => {
    const vision = fakeVision();
    const result = await run(vision, mockApi(), {
      bytes: new Uint8Array([1]),
      mediaType: "image/gif",
    });
    expect(result).toMatchObject({ ok: false, code: "unsupported_type" });
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("refuses an image over 10 MB before any model call", async () => {
    const vision = fakeVision();
    const result = await run(vision, mockApi(), {
      bytes: new Uint8Array(IMPORT_MAX_BYTES + 1),
      mediaType: "image/jpeg",
    });
    expect(result).toMatchObject({ ok: false, code: "too_large" });
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it.each([
    ["image/png", JPEG_BYTES],
    ["image/jpeg", WEBP_BYTES],
    ["image/webp", PNG_BYTES],
    ["image/png", new TextEncoder().encode("%PDF-1.7 not an image")],
    ["image/jpeg", Uint8Array.from([1, 2, 3])],
  ])(
    "refuses %s whose bytes are not that format, before any model call",
    async (mediaType, bytes) => {
      const vision = fakeVision();
      const result = await run(vision, mockApi(), { bytes, mediaType });
      expect(result).toMatchObject({ ok: false, code: "not_an_image" });
      if (!result.ok) expect(result.message).toMatch(/PNG, JPEG or WebP/);
      expect(vision.readTables).not.toHaveBeenCalled();
      expect(trackGenSpend).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["image/png", PNG_BYTES],
    ["image/jpeg", JPEG_BYTES],
    ["image/webp", WEBP_BYTES],
  ])("accepts %s with a matching signature", async (mediaType, bytes) => {
    const result = await run(fakeVision(), mockApi(), { bytes, mediaType });
    expect(result.ok).toBe(true);
  });

  it("refuses an empty upload", async () => {
    const result = await run(fakeVision(), mockApi(), {
      bytes: new Uint8Array(0),
      mediaType: "image/webp",
    });
    expect(result).toMatchObject({ ok: false, code: "empty" });
  });

  it("logs the cost and records the spend for each import", async () => {
    await run(fakeVision());
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", inputTokens: 1_500, outputTokens: 300 }),
      "floor-plan image import cost log"
    );
    expect(trackGenSpend).toHaveBeenCalledWith(expect.any(Number), log);
    expect(trackGenSpend.mock.calls[0]![0]).toBeGreaterThan(0);
  });

  it("drops an import that cost more than the per-import cap, still recording the spend", async () => {
    const vision = fakeVision({ usage: { inputTokens: 5_000_000, outputTokens: 0 } });
    const result = await run(vision);
    expect(result).toMatchObject({ ok: false, code: "over_cost_cap" });
    expect(trackGenSpend.mock.calls[0]![0]).toBeGreaterThan(IMPORT_MAX_COST_MICRO_USD);
  });

  it("says so when the image holds no tables, with a way forward", async () => {
    const result = await run(fakeVision({ tables: [] }));
    expect(result).toMatchObject({ ok: false, code: "no_tables" });
    if (!result.ok) expect(result.message).toMatch(/clearer|try/i);
  });

  it("answers unavailable when the model call fails, and records the worst case", async () => {
    const vision = { readTables: vi.fn().mockRejectedValue(new Error("529")) };
    const result = await run(vision);
    expect(result).toMatchObject({ ok: false, code: "unavailable" });
    expect(trackGenSpend).toHaveBeenCalledTimes(1);
  });

  it("passes a refused proposal (a full plan) back as a refusal", async () => {
    const api = mockApi();
    api.floorPlans.getById.mockResolvedValue({
      ...PLAN,
      layoutJson: { width: 20, height: 20, gridSize: 20 },
      tables: [
        {
          id: "t",
          name: "X",
          capacity: 2,
          updatedAt: "x",
          shapeMetadata: { x: 0, y: 0, width: 20, height: 20, shape: "square" },
        },
      ],
    });
    const result = await run(fakeVision(), api);
    expect(result).toMatchObject({ ok: false, code: "proposal_refused" });
  });

  describe("the plan is authorized before any model call", () => {
    async function refusedWith(setup: (api: ReturnType<typeof mockApi>) => void) {
      const api = mockApi();
      setup(api);
      const vision = fakeVision();
      const result = await run(vision, api);
      expect(vision.readTables).not.toHaveBeenCalled();
      expect(trackGenSpend).not.toHaveBeenCalled();
      return result;
    }

    it("refuses a plan of another venue", async () => {
      const result = await refusedWith((api) =>
        api.floorPlans.getById.mockResolvedValue({ ...PLAN, venueId: "other" })
      );
      expect(result).toMatchObject({ ok: false, code: "proposal_refused" });
    });

    it("refuses a missing plan with the api's reason", async () => {
      const result = await refusedWith((api) =>
        api.floorPlans.getById.mockRejectedValue({
          problemDetails: { status: 404, detail: "Floor plan not found." },
        })
      );
      expect(result).toMatchObject({ ok: false, code: "proposal_refused" });
    });

    it("answers a transient read failure with a retry message", async () => {
      const result = await refusedWith((api) =>
        api.floorPlans.getById.mockRejectedValue(new Error("timeout"))
      );
      expect(result).toMatchObject({ ok: false, code: "unavailable" });
      if (!result.ok) expect(result.message).toMatch(/try again/i);
    });
  });
});
