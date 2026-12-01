import { describe, it, expect, vi } from "vitest";
import {
  checkUntil,
  namedTableIds,
  tablePauseRule,
  findTablePause,
} from "./gen-agent-pause-tools.js";
import { UNTIL_REOPENED } from "./gen-agent-closure-support.js";

/**
 * `checkUntil`, `namedTableIds`, `tablePauseRule` and `findTablePause` had no
 * direct tests: the only guard on whether a table pause ends up with a correct
 * date, resolves staff's table names right, or resumes the one pause that
 * actually holds the named tables was manual review.
 */

function createMockApiClient() {
  return { tables: { list: vi.fn() }, availability: { getConfig: vi.fn() } };
}

function configState(dateRules: unknown[] = []) {
  return {
    version: 7,
    source: "rows",
    config: {
      schedules: [],
      venueServices: [],
      scheduleServices: [],
      assignments: [],
      dateRules,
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
    expect(api.tables.list).toHaveBeenCalledWith({ venueId: "venue-1", limit: 100 });
  });

  it("surfaces an unresolved table as an error, with no changes made", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });

    await expect(namedTableIds(api as never, "venue-1", ["99"])).resolves.toEqual({
      error: expect.stringContaining("Nothing was changed."),
    });
  });
});

describe("tablePauseRule", () => {
  it("builds a tables closure from today with no section scope", () => {
    const rule = tablePauseRule(["t-1", "t-2"], "2026-01-15", "2026-02-01");
    expect(rule).toMatchObject({
      kind: "closure",
      targetKind: "tables",
      tableIds: ["t-1", "t-2"],
      startsOn: "2026-01-15",
      endsOn: "2026-02-01",
      window: null,
    });
    expect(typeof rule.id).toBe("string");
    expect(rule.id).not.toHaveLength(0);
  });
});

describe("findTablePause", () => {
  it("finds the one table pause that holds exactly the named tables", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfig.mockResolvedValue(
      configState([{ id: "c1", kind: "closure", targetKind: "tables", tableIds: ["t-1"] }])
    );

    const found = await findTablePause(api as never, "venue-1", ["12"], undefined);
    expect(found).toMatchObject({ rule: { id: "c1" } });
  });

  it("errors when no table pause matches those tables", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfig.mockResolvedValue(configState([]));

    await expect(findTablePause(api as never, "venue-1", ["12"], undefined)).resolves.toEqual({
      error: expect.stringContaining("aren't paused together"),
    });
  });

  it("errors when more than one table pause holds those tables", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfig.mockResolvedValue(
      configState([
        { id: "c1", kind: "closure", targetKind: "tables", tableIds: ["t-1"] },
        { id: "c2", kind: "closure", targetKind: "tables", tableIds: ["t-1"] },
      ])
    );

    await expect(findTablePause(api as never, "venue-1", ["12"], undefined)).resolves.toEqual({
      error: expect.stringContaining("can't be told apart"),
    });
  });

  it("ignores section-scoped table closures when matching by table ids", async () => {
    const api = createMockApiClient();
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", tableNumber: "12" }] });
    api.availability.getConfig.mockResolvedValue(
      configState([
        {
          id: "c1",
          kind: "closure",
          targetKind: "tables",
          tableIds: ["t-1"],
          sectionId: "sec-1",
        },
      ])
    );

    await expect(findTablePause(api as never, "venue-1", ["12"], undefined)).resolves.toEqual({
      error: expect.stringContaining("aren't paused together"),
    });
  });
});
