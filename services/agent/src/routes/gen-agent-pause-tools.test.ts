import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { createAgentTools } from "./gen-agent-tools.js";
import {
  checkUntil,
  namedTableIds,
  tablePauseTarget,
  findTablePause,
} from "./gen-agent-pause-tools.js";
import { UNTIL_REOPENED } from "./gen-agent-closure-support.js";

function createMockApiClient() {
  return { tables: { list: vi.fn() }, availability: { getConfigV2: vi.fn() } };
}

function configState(availabilityBlocks: unknown[] = []) {
  return {
    version: 7,
    source: "rows",
    config: {
      venueServices: [],
      weeklySchedules: [],
      weeklyScheduleServices: [],
      dateExceptions: [],
      availabilityBlocks,
      availabilityBlockTables: [],
    },
  };
}

describe("checkUntil", () => {
  it("returns no end date for the open-ended literal", () => {
    expect(checkUntil(UNTIL_REOPENED, "2026-01-15")).toEqual({ endsOn: null });
  });

  it("accepts a future date", () => {
    expect(checkUntil("2026-02-01", "2026-01-15")).toEqual({ endsOn: "2026-02-01" });
  });

  it("accepts today itself as the last date", () => {
    expect(checkUntil("2026-01-15", "2026-01-15")).toEqual({ endsOn: "2026-01-15" });
  });

  it("errors on a date that can't be read", () => {
    expect(checkUntil("next friday", "2026-01-15")).toEqual({
      error: expect.stringContaining("can't be read"),
    });
  });

  it("errors on a date already in the past", () => {
    expect(checkUntil("2026-01-14", "2026-01-15")).toEqual({
      error: expect.stringContaining("is in the past"),
    });
  });
});

describe("namedTableIds", () => {
  it("resolves staff's table references to ids and canonical names", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({
      data: [
        { id: "t-1", tableNumber: "12", name: "Patio 2" },
        { id: "t-2", tableNumber: "7", name: null },
      ],
    });

    await expect(namedTableIds(api as never, "venue-1", ["12", "7"])).resolves.toEqual({
      ids: ["t-1", "t-2"],
      names: ["Patio 2", "7"],
    });
    expect(api.tables.list).toHaveBeenCalledWith({
      venueId: "venue-1",
      limit: 100,
      activeOnly: true,
    });
  });

  it("surfaces an unresolved table as an error, with no changes made", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });

    await expect(namedTableIds(api as never, "venue-1", ["99"])).resolves.toEqual({
      error: expect.stringContaining("Nothing was changed."),
    });
  });
});

describe("tablePauseTarget (ADR-041 V2)", () => {
  it("builds a PAT-allowlisted AvailabilityBlock(targetKind: table) from today", () => {
    const target = tablePauseTarget(["t-1", "t-2"], "2026-01-15", "2026-02-01");
    expect(target.kind).toBe("block");
    if (target.kind !== "block") return;
    expect(target.block).toMatchObject({
      targetKind: "table",
      tableIds: ["t-1", "t-2"],
      startsOn: "2026-01-15",
      endsOn: "2026-02-01",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "pause",
    });
    expect(typeof target.block.id).toBe("string");
    expect(target.block.id).not.toHaveLength(0);
    // Exact key allowlist matching services/reservations/src/middleware/pat-write-scope.ts
    expect(Object.keys(target.block).sort()).toEqual([
      "endsOn",
      "excludedDates",
      "id",
      "repeatWeekdays",
      "source",
      "startsOn",
      "tableIds",
      "targetKind",
      "window",
    ]);
  });
});

describe("findTablePause (ADR-041 V2)", () => {
  it("finds the one table pause block that holds exactly the named tables", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfigV2.mockResolvedValue(
      configState([
        {
          id: "b1",
          targetKind: "table",
          tableIds: ["t-1"],
          startsOn: "2026-01-15",
          endsOn: null,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "pause",
        },
      ])
    );

    const found = await findTablePause(api as never, "venue-1", ["12"], undefined);
    expect(found).toMatchObject({ block: { id: "b1" } });
  });

  it("errors when no table pause matches those tables", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfigV2.mockResolvedValue(configState([]));

    await expect(findTablePause(api as never, "venue-1", ["12"], undefined)).resolves.toEqual({
      error: expect.stringContaining("aren't paused together"),
    });
  });

  it("errors when more than one table pause holds those tables", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfigV2.mockResolvedValue(
      configState([
        {
          id: "b1",
          targetKind: "table",
          tableIds: ["t-1"],
          startsOn: "2026-01-15",
          endsOn: null,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "pause",
        },
        {
          id: "b2",
          targetKind: "table",
          tableIds: ["t-1"],
          startsOn: "2026-01-16",
          endsOn: null,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ])
    );

    await expect(findTablePause(api as never, "venue-1", ["12"], undefined)).resolves.toEqual({
      error: expect.stringContaining("can't be told apart"),
    });
  });

  it("ignores section blocks and Tonight table blocks", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfigV2.mockResolvedValue(
      configState([
        {
          id: "b-sec",
          targetKind: "section",
          sectionId: "sec-1",
          startsOn: "2026-01-15",
          endsOn: null,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
        {
          id: "b-tonight",
          targetKind: "table",
          tableIds: ["t-1"],
          startsOn: "2026-01-15",
          endsOn: "2026-01-15",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "tonight",
        },
      ])
    );

    await expect(findTablePause(api as never, "venue-1", ["12"], undefined)).resolves.toEqual({
      error: expect.stringContaining("aren't paused together"),
    });
  });
});

describe("pauses after midnight, while last night's service still runs (#14390)", () => {
  /** Open every day, 17:00 to 02:00. */
  const lateConfig = {
    venueServices: [{ id: "vs1", name: "Dinner", position: 0 }],
    weeklySchedules: [{ id: "ws1", name: "Default", isDefault: true }],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss${weekday}`,
      weeklyScheduleId: "ws1",
      venueServiceId: "vs1",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1500,
      closesAt: 1560,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online"],
    })),
    dateExceptions: [],
    availabilityBlocks: [] as unknown[],
    availabilityBlockTables: [],
  };
  const pauseBlock = {
    id: "b1",
    targetKind: "channel",
    channels: ["online"],
    startsOn: "2026-11-01",
    endsOn: "2026-11-01",
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "pause",
  };
  const NO_BOOKINGS = { reservations: 0, covers: 0, groups: [] };

  function lateApi(availabilityBlocks: unknown[] = []) {
    return {
      tables: { list: vi.fn().mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] }) },
      availability: {
        getConfigV2: vi
          .fn()
          .mockResolvedValue({ version: 7, config: { ...lateConfig, availabilityBlocks } }),
        getClosureImpactV2: vi.fn().mockResolvedValue(NO_BOOKINGS),
        createClosureV2: vi.fn().mockResolvedValue({ ruleId: "b9", version: 8, changeId: "c1" }),
        reopenClosureV2: vi.fn().mockResolvedValue({ version: 8, changeId: "c2" }),
      },
    };
  }

  function run(api: ReturnType<typeof lateApi>, toolName: string, input: Record<string, unknown>) {
    const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
    const tools = createAgentTools(log as never, api as never, {
      venueId: "v1",
      timeZone: "America/Los_Angeles",
      confirmedAction: { actionId: "call-1", toolName, toolInput: input },
    });
    return tools[toolName]!.execute!(
      input as never,
      { toolCallId: "call-1", messages: [] } as never
    );
  }

  beforeEach(() => {
    // Nov 2, 00:30 in Los Angeles: the Nov 1 dinner runs until 02:00.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-02T08:30:00.000Z") });
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["pause_online_booking", {}],
    ["pause_tables", { tables: ["12"] }],
  ])("%s covers the rest of the running night", async (toolName, input) => {
    const api = lateApi();

    await run(api, toolName, { ...input, until: "2026-11-01" });

    expect(api.availability.createClosureV2).toHaveBeenCalledWith(
      "v1",
      expect.objectContaining({
        target: expect.objectContaining({
          block: expect.objectContaining({ startsOn: "2026-11-01", endsOn: "2026-11-01" }),
        }),
      }),
      expect.anything()
    );
  });

  it("resumes a pause that ends with the running night", async () => {
    const api = lateApi([pauseBlock]);

    await run(api, "resume_online_booking", {});

    expect(api.availability.reopenClosureV2).toHaveBeenCalledTimes(1);
  });

  it("finds a table pause that ends with the running night", async () => {
    const api = lateApi([
      { ...pauseBlock, targetKind: "table", channels: undefined, tableIds: ["t-1"] },
    ]);

    await expect(
      findTablePause(api as never, "v1", ["12"], "America/Los_Angeles")
    ).resolves.toMatchObject({ block: { id: "b1" } });
  });
});
