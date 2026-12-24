import { describe, it, expect, vi } from "vitest";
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
