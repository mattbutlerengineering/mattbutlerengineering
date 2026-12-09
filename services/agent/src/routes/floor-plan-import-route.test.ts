import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";

const spend = vi.hoisted(() => ({
  getGenSpendToday: vi.fn(),
  isSpendTrackingDegraded: vi.fn(() => false),
  trackGenSpend: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/gen-spend-ceiling.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...spend,
}));
vi.mock("@mbe/auth/fastify", () => ({
  // The x-user header stands in for the token: "anon" is unauthenticated.
  requireAuth: vi.fn(
    async (
      req: { user?: { id: string }; headers: Record<string, string | string[] | undefined> },
      reply: { code: (n: number) => { send: (b: unknown) => unknown } }
    ) => {
      const id = String(req.headers["x-user"] ?? "u1");
      if (id === "anon")
        return reply
          .code(401)
          .send({ type: "about:blank", title: "Unauthorized", status: 401, detail: "No token." });
      req.user = { id };
    }
  ),
}));

import { createFloorPlanImportRoutes, IMPORT_PATH } from "./floor-plan-import-route.js";
import { IMPORT_MAX_BYTES, type VisionClient } from "./floor-plan-image-import.js";
import { PNG_BYTES } from "./floor-plan-image-fixtures.js";

const PLAN = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  layoutJson: { width: 800, height: 600, gridSize: 20 },
  tables: [],
};
const api = {
  floorPlans: {
    getById: vi.fn().mockResolvedValue(PLAN),
    propose: vi.fn().mockResolvedValue({ applied: [], blocked: [] }),
  },
  floorPlanSections: { list: vi.fn().mockResolvedValue([]) },
  tables: { list: vi.fn().mockResolvedValue({ data: [], pagination: { totalPages: 1 } }) },
};
const vision: VisionClient = {
  readTables: vi.fn().mockResolvedValue({
    tables: [{ seats: 4 }],
    usage: { inputTokens: 1000, outputTokens: 100 },
  }),
};

let app: FastifyInstance;
async function build(enabled = true) {
  app = Fastify();
  await app.register(rateLimit, { global: false });
  await app.register(
    createFloorPlanImportRoutes({
      enabled: () => enabled,
      vision: () => vision,
      api: () => api as never,
    })
  );
  await app.ready();
}
const PNG = Buffer.from(PNG_BYTES);
const post = (
  body: Buffer,
  type = "image/png",
  query = "?venueId=v1&floorPlanId=fp1",
  user = "u1"
) =>
  app.inject({
    method: "POST",
    url: `${IMPORT_PATH}${query}`,
    headers: { "content-type": type, "x-user": user },
    payload: body,
  });

beforeEach(() => {
  vi.clearAllMocks();
  spend.getGenSpendToday.mockResolvedValue({ generations: 0, costMicroUsd: 0 });
});
afterEach(() => app.close());

describe("POST /api/gen/floor-plan-import", () => {
  it("returns a proposal for an image", async () => {
    await build();
    const res = await post(PNG);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.proposal.rows).toHaveLength(1);
  });

  it("is off (404) until the flag is on, and calls no model", async () => {
    await build(false);
    const res = await post(PNG);
    expect(res.statusCode).toBe(404);
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("refuses an unsupported type with 415", async () => {
    await build();
    expect((await post(Buffer.from([1]), "image/gif")).statusCode).toBe(415);
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("refuses an image over 10 MB with 413", async () => {
    await build();
    const res = await post(Buffer.alloc(IMPORT_MAX_BYTES + 1), "image/jpeg");
    expect(res.statusCode).toBe(413);
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("requires the venue and plan", async () => {
    await build();
    expect((await post(PNG, "image/png", "")).statusCode).toBe(400);
  });

  it("refuses with 503 once the daily spend ceiling is reached", async () => {
    spend.getGenSpendToday.mockResolvedValue({ generations: 9, costMicroUsd: 999_999_999 });
    await build();
    const res = await post(PNG);
    expect(res.statusCode).toBe(503);
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when the spend counter is unreadable", async () => {
    spend.getGenSpendToday.mockRejectedValue(new Error("db down"));
    await build();
    expect((await post(PNG)).statusCode).toBe(503);
  });

  it("maps an image with no tables to 422 with a message", async () => {
    (vision.readTables as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      tables: [],
      usage: { inputTokens: 10, outputTokens: 1 },
    });
    await build();
    const res = await post(PNG);
    expect(res.statusCode).toBe(422);
    expect(res.json().detail).toMatch(/No tables/);
  });

  it("refuses bytes that are not the declared image with 415, before any model call", async () => {
    await build();
    const res = await post(Buffer.from([1, 2, 3]));
    expect(res.statusCode).toBe(415);
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("answers 401 without auth, before the flag, the body or the model", async () => {
    await build();
    const res = await post(PNG, "image/png", "?venueId=v1&floorPlanId=fp1", "anon");
    expect(res.statusCode).toBe(401);
    expect(vision.readTables).not.toHaveBeenCalled();
  });

  it("checks auth and the flag before parsing the body: no parse for a wrong type either", async () => {
    await build(false);
    expect((await post(PNG, "image/gif", "?venueId=v1&floorPlanId=fp1", "anon")).statusCode).toBe(
      401
    );
    expect((await post(PNG, "image/gif")).statusCode).toBe(404);
  });

  it("answers 429 after 10 imports an hour, per user", async () => {
    await build();
    for (let i = 0; i < 10; i += 1) expect((await post(PNG)).statusCode).toBe(200);
    expect((await post(PNG)).statusCode).toBe(429);
    expect((await post(PNG, "image/png", "?venueId=v1&floorPlanId=fp1", "u2")).statusCode).toBe(
      200
    );
  });

  it("refuses a floor plan of another venue instead of proposing", async () => {
    api.floorPlans.getById.mockResolvedValueOnce({ ...PLAN, venueId: "other" });
    await build();
    const res = await post(PNG);
    expect(res.statusCode).toBe(422);
    expect(res.json().data).toBeUndefined();
    expect(api.floorPlans.propose).not.toHaveBeenCalled();
    expect(vision.readTables).not.toHaveBeenCalled();
    expect(spend.trackGenSpend).not.toHaveBeenCalled();
  });
});
