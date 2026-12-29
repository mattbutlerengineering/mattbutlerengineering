import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { ZodType } from "zod";
import { createAgentTools } from "./gen-agent-tools.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

const UPDATED_AT = "2026-05-01T00:00:00.000Z";

function table(name: string, fields: Record<string, unknown> = {}) {
  return {
    id: `id-${name}`,
    name,
    capacity: 4,
    sectionId: null,
    updatedAt: UPDATED_AT,
    shapeMetadata: { x: 40, y: 40, width: 60, height: 60, shape: "square" },
    ...fields,
  };
}

const TABLES = [
  table("T1"),
  table("P1", { sectionId: "sec-patio" }),
  table("P2", { sectionId: "sec-patio", capacity: 2 }),
];

const PLAN = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  layoutJson: { width: 800, height: 600, gridSize: 20 },
  tables: TABLES,
};

function mockApi() {
  return {
    floorPlans: {
      getById: vi.fn().mockResolvedValue(PLAN),
      propose: vi.fn().mockResolvedValue({ applied: [], blocked: [] }),
    },
    floorPlanSections: { list: vi.fn().mockResolvedValue([{ id: "sec-patio", name: "Patio" }]) },
    tables: {
      list: vi.fn().mockResolvedValue({ data: TABLES, pagination: { totalPages: 1 } }),
    },
  };
}

type Result = {
  ok?: boolean;
  executed?: boolean;
  error?: string;
  nothingToChange?: boolean;
  proposal?: { proposalId: string; floorPlanId: string; rows: unknown[]; blocked: unknown[] };
};

let api: ReturnType<typeof mockApi>;

beforeEach(() => {
  api = mockApi();
});

function proposalTool(floorPlanId: string | undefined = "fp1") {
  const tools = createAgentTools(log, api as never, {
    venueId: "v1",
    ...(floorPlanId ? { floorPlanId } : {}),
  });
  return tools["propose_floor_plan_changes"]!;
}

const run = (ops: unknown[], floorPlanId: string | undefined = "fp1") =>
  proposalTool(floorPlanId).execute!({ ops } as never, {
    toolCallId: "call-1",
    messages: [],
    context: undefined as never,
  }) as Promise<Result>;

describe("propose_floor_plan_changes", () => {
  it("is not a write tool: it changes nothing, so there is no confirm bar", () => {
    expect(GEN_WRITE_TOOL_NAMES).not.toContain("propose_floor_plan_changes");
  });

  it("finds a table and a section named without their accents (#14770)", async () => {
    const cafe = table("Café 1", { sectionId: "sec-patio" });
    api.floorPlans.getById.mockResolvedValue({ ...PLAN, tables: [cafe] });
    api.floorPlanSections.list.mockResolvedValue([{ id: "sec-patio", name: "Véranda" }]);

    const byTable = await run([{ op: "update", table: "cafe 1", seats: 2 }]);
    expect(byTable.proposal!.rows).toMatchObject([{ tableId: "id-Café 1" }]);
    const bySection = await run([{ op: "remove", section: "veranda" }]);
    expect(bySection.proposal!.rows).toMatchObject([{ tableId: "id-Café 1" }]);
  });

  it("turns named changes into id rows, placing new tables itself, after a dry run", async () => {
    const result = await run([
      { op: "update", table: "t1", seats: 2 },
      { op: "remove", table: "P2" },
      { op: "add", seats: 2, shape: "square", section: "patio" },
    ]);

    expect(result.ok).toBe(true);
    expect(result.proposal).toMatchObject({ floorPlanId: "fp1", blocked: [] });
    expect(result.proposal!.proposalId).toEqual(expect.any(String));
    expect(result.proposal!.rows).toEqual([
      { op: "update", tableId: "id-T1", baseUpdatedAt: UPDATED_AT, seats: 2 },
      { op: "remove", tableId: "id-P2", baseUpdatedAt: UPDATED_AT },
      {
        op: "add",
        name: "T2",
        seats: 2,
        shape: "square",
        x: expect.any(Number),
        y: expect.any(Number),
        width: 60,
        height: 60,
        sectionId: "sec-patio",
      },
    ]);
    expect(api.floorPlans.propose).toHaveBeenCalledTimes(1);
    expect(api.floorPlans.propose).toHaveBeenCalledWith("fp1", {
      rows: result.proposal!.rows,
      dryRun: true,
    });
  });

  it("changes every table of a named section, leaving the ones already as asked", async () => {
    const result = await run([{ op: "update", section: "Patio", seats: 2 }]);

    expect(result.proposal!.rows).toEqual([
      { op: "update", tableId: "id-P1", baseUpdatedAt: UPDATED_AT, seats: 2 },
    ]);
  });

  it("says there is nothing to change without asking the checker", async () => {
    const result = await run([{ op: "update", table: "P2", seats: 2 }]);

    expect(result).toMatchObject({ executed: false, nothingToChange: true });
    expect(api.floorPlans.propose).not.toHaveBeenCalled();
  });

  it("never takes coordinates from the model", () => {
    const schema = proposalTool().inputSchema as ZodType;
    const parsed = schema.parse({ ops: [{ op: "add", seats: 2, x: 5, y: 5 }] });

    expect(parsed).toEqual({ ops: [{ op: "add", seats: 2 }] });
  });

  it("returns the checker's blocked rows with the proposal, but tells the model only counts", async () => {
    const blocked = [
      {
        tableId: "id-T1",
        tableName: "T1",
        reason: "has_upcoming",
        bookings: [
          {
            reservationId: "r1",
            guestName: "Ana Ruiz",
            date: "2099-01-01",
            startTime: "2099-01-01T19:00:00.000Z",
            partySize: 4,
          },
        ],
      },
    ];
    api.floorPlans.propose.mockResolvedValue({ applied: [], blocked });

    const result = await run([{ op: "remove", table: "T1" }]);
    const forModel = await proposalTool().toModelOutput!({
      toolCallId: "call-1",
      input: {},
      output: result,
    });

    expect(result.proposal!.blocked).toEqual(blocked);
    expect(forModel).toEqual({
      type: "json",
      value: expect.objectContaining({
        proposed: 1,
        blocked: [{ table: "T1", reason: "has_upcoming", upcomingBookings: 1 }],
      }),
    });
    expect(JSON.stringify(forModel)).not.toContain("Ana Ruiz");
  });

  it("passes non-object tool outputs through toModelOutput without throwing (#13623)", async () => {
    const stub = JSON.stringify({ ok: true, note: "eval stub: no real data" });
    const forModel = await proposalTool().toModelOutput!({
      toolCallId: "call-stub",
      input: {},
      output: stub,
    });
    expect(forModel).toEqual({ type: "json", value: stub });

    expect(
      await proposalTool().toModelOutput!({
        toolCallId: "call-null",
        input: {},
        output: null,
      })
    ).toEqual({ type: "json", value: null });
  });

  it.each([
    ["an unknown table", [{ op: "remove", table: "T9" }], /No table called T9.*T1, P1, P2/],
    ["an unknown section", [{ op: "remove", section: "Bar" }], /No section called Bar.*Patio/],
    ["a change naming no table", [{ op: "update", seats: 2 }], /which table/i],
    ["an add with no seat count", [{ op: "add" }], /how many seats/i],
    [
      "more than 40 changes",
      Array.from({ length: 41 }, () => ({ op: "add", seats: 2 })),
      /at most 40/,
    ],
  ])("refuses %s without writing or checking", async (_label, ops, message) => {
    const result = await run(ops);

    expect(result.executed).toBe(false);
    expect(result.error).toMatch(message);
    expect(api.floorPlans.propose).not.toHaveBeenCalled();
  });

  it("asks which one when two tables share a name", async () => {
    api.floorPlans.getById.mockResolvedValue({
      ...PLAN,
      tables: [table("T1"), table("t1", { id: "other" })],
    });

    const result = await run([{ op: "remove", table: "T1" }]);

    expect(result).toMatchObject({ executed: false, error: expect.stringMatching(/Ask which/) });
  });

  it("says when the plan has no free space for a new table", async () => {
    api.floorPlans.getById.mockResolvedValue({
      ...PLAN,
      layoutJson: { width: 80, height: 80, gridSize: 20 },
    });

    const result = await run([{ op: "add", seats: 2 }]);

    expect(result.error).toMatch(/no free space/i);
  });

  it.each([
    ["no floor plan is open", () => run([{ op: "remove", table: "T1" }], "")],
    [
      "the open plan is another venue's",
      () => {
        api.floorPlans.getById.mockResolvedValue({ ...PLAN, venueId: "v2" });
        return run([{ op: "remove", table: "T1" }]);
      },
    ],
  ])("points to the editor when %s", async (_label, call) => {
    const result = await call();

    expect(result).toMatchObject({
      executed: false,
      error: expect.stringMatching(/floor plan editor/),
    });
    expect(api.floorPlans.propose).not.toHaveBeenCalled();
  });

  it("passes on why the checker refused a row", async () => {
    api.floorPlans.propose.mockRejectedValue(
      Object.assign(new Error("400"), {
        problemDetails: { status: 400, detail: "A table called T1 already exists" },
      })
    );

    const result = await run([{ op: "update", table: "P1", name: "T1" }]);

    expect(result).toMatchObject({ executed: false, error: "A table called T1 already exists" });
  });

  it("says editing by chat is unavailable when the checker cannot be reached", async () => {
    api.floorPlans.propose.mockRejectedValue(new TypeError("fetch failed"));

    const result = await run([{ op: "remove", table: "T1" }]);

    expect(result).toMatchObject({ executed: false, error: expect.stringMatching(/unavailable/) });
  });
});

describe("two changes to one table", () => {
  it("merges a section change and a table change into one row", async () => {
    const result = (await run([
      { op: "update", section: "Patio", seats: 6 },
      { op: "update", table: "P1", name: "Window" },
    ])) as Result;

    expect(result.proposal?.rows).toEqual([
      { op: "update", tableId: "id-P1", baseUpdatedAt: UPDATED_AT, seats: 6, name: "Window" },
      { op: "update", tableId: "id-P2", baseUpdatedAt: UPDATED_AT, seats: 6 },
    ]);
  });

  it("lets a remove win over a change to the same table", async () => {
    const result = (await run([
      { op: "update", section: "Patio", seats: 6 },
      { op: "remove", table: "P1" },
    ])) as Result;

    expect(result.proposal?.rows).toEqual([
      { op: "remove", tableId: "id-P1", baseUpdatedAt: UPDATED_AT },
      { op: "update", tableId: "id-P2", baseUpdatedAt: UPDATED_AT, seats: 6 },
    ]);
  });
});

describe("edge cases (#11476)", () => {
  it("keeps a new table off one being removed, which the manager may keep", async () => {
    api.floorPlans.getById.mockResolvedValue({ ...PLAN, tables: [table("T1")] });

    const result = await run([
      { op: "remove", table: "T1" },
      { op: "add", seats: 4, shape: "square" },
    ]);

    const add = result.proposal!.rows[1] as { x: number; y: number };
    // T1 is a 60x60 square at (40, 40); one 20px grid square must stay clear.
    expect(Math.abs(add.x - 40) >= 80 || Math.abs(add.y - 40) >= 80).toBe(true);
  });

  it("names a new table clear of venue tables beyond the first page", async () => {
    api.tables.list.mockImplementation(async ({ page = 1 }: { page?: number }) => ({
      data: page === 1 ? TABLES : [table("T2")],
      pagination: { page, limit: 100, total: 101, totalPages: 2 },
    }));

    const result = await run([{ op: "add", seats: 2 }]);

    expect(result.proposal!.rows).toEqual([expect.objectContaining({ name: "T3" })]);
  });

  it.each([
    ["a later add asks for", { op: "add", seats: 2, name: "T2" }],
    ["a rename asks for", { op: "update", table: "P1", name: "T2" }],
  ])("does not give an unnamed add the name %s", async (_label, named) => {
    const result = await run([{ op: "add", seats: 2 }, named]);

    const names = (result.proposal!.rows as Array<{ name?: string }>).map((r) => r.name);
    expect(names.sort()).toEqual(["T2", "T3"]);
  });

  it("lets a later change put a table back to how it is now", async () => {
    const result = await run([
      { op: "update", section: "Patio", seats: 6 },
      { op: "update", table: "P1", seats: 4 },
    ]);

    expect(result.proposal!.rows).toEqual([
      { op: "update", tableId: "id-P2", baseUpdatedAt: UPDATED_AT, seats: 6 },
    ]);
  });
});
