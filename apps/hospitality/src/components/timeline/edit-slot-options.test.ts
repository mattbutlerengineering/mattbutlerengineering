import { describe, it, expect } from "vitest";
import type { TimeSlot } from "@mbe/types";
import {
  dateOptions,
  offeredTableIds,
  partySizeFlags,
  slotPartySizes,
  startTimeOptions,
} from "./edit-slot-options.js";

const table = (id: string) => ({ id, name: id, capacity: 4, minCovers: 1, maxCovers: 4 });

const SLOTS: TimeSlot[] = [
  { time: "2026-05-14T17:00:00.000Z", available: true, tables: [table("t1"), table("t2")] },
  { time: "2026-05-14T17:30:00.000Z", available: false, tables: [] },
  { time: "2026-05-14T18:30:00.000Z", available: true, tables: [table("t2")] },
] as TimeSlot[];

describe("startTimeOptions", () => {
  it("offers only available slots, in clock order", () => {
    expect(startTimeOptions(SLOTS, "UTC", "2026-05-14T17:00:00.000Z")).toEqual(["17:00", "18:30"]);
  });

  it("does not offer an unavailable slot", () => {
    expect(startTimeOptions(SLOTS, "UTC", "2026-05-14T17:00:00.000Z")).not.toContain("17:30");
  });

  it("keeps the reservation's current start selectable when the engine no longer offers it", () => {
    expect(startTimeOptions(SLOTS, "UTC", "2026-05-14T19:00:00.000Z")).toEqual([
      "17:00",
      "18:30",
      "19:00",
    ]);
  });

  it("sorts in service-day order, so a past-midnight slot comes last", () => {
    const late = [
      ...SLOTS,
      { time: "2026-05-15T01:00:00.000Z", available: true, tables: [] },
    ] as TimeSlot[];
    expect(startTimeOptions(late, "UTC", "2026-05-14T17:00:00.000Z")).toEqual([
      "17:00",
      "18:30",
      "01:00",
    ]);
  });

  it("returns null with no slots, so the form falls back to free entry", () => {
    expect(startTimeOptions([], "UTC", "2026-05-14T17:00:00.000Z")).toBeNull();
  });
});

describe("offeredTableIds", () => {
  it("lists the tables free at the chosen start", () => {
    expect(offeredTableIds(SLOTS, "UTC", "18:30", "t9")).toEqual(new Set(["t2", "t9"]));
  });

  it("keeps the current table selectable", () => {
    expect(offeredTableIds(SLOTS, "UTC", "17:00", "t7")?.has("t7")).toBe(true);
  });

  it("drops the current table once the start moves off the original", () => {
    expect(offeredTableIds(SLOTS, "UTC", "18:30", null)).toEqual(new Set(["t2"]));
  });

  it("does not narrow when the start is not a listed slot", () => {
    expect(offeredTableIds(SLOTS, "UTC", "19:00", "t1")).toBeNull();
  });
});

describe("dateOptions", () => {
  const DAYS = [
    { date: "2026-05-16", hasAvailability: true },
    { date: "2026-05-15", hasAvailability: true, closure: { message: "Closed" } },
    { date: "2026-05-17", hasAvailability: false },
    { date: "2026-05-18", hasAvailability: true },
  ];

  it("keeps open dates and drops closed and unbookable ones, in calendar order", () => {
    expect(dateOptions(DAYS, "2026-05-16")).toEqual(["2026-05-16", "2026-05-18"]);
  });

  it("adds the reservation's own date even when it is closed or outside the window", () => {
    expect(dateOptions(DAYS, "2026-05-01")).toEqual(["2026-05-01", "2026-05-16", "2026-05-18"]);
    expect(dateOptions(DAYS, "2026-05-17")).toContain("2026-05-17");
  });

  it("keeps every extra date it is told to, such as the currently selected one", () => {
    expect(dateOptions(DAYS, "2026-05-16", "2026-05-17")).toEqual([
      "2026-05-16",
      "2026-05-17",
      "2026-05-18",
    ]);
  });
});

describe("slotPartySizes", () => {
  const BOUNDED = [
    { time: "2026-05-14T17:00:00.000Z", available: true, partySizes: { min: 2, max: 6 } },
    { time: "2026-05-14T17:30:00.000Z", available: false, partySizes: { min: 1, max: 9 } },
    { time: "2026-05-14T18:30:00.000Z", available: true },
  ] as TimeSlot[];

  it("reads the bounds of the available slot at the chosen start", () => {
    expect(slotPartySizes(BOUNDED, "UTC", "17:00")).toEqual({ min: 2, max: 6 });
  });

  it("is null when the slot has no bounds (an older server), is unavailable or is not listed", () => {
    expect(slotPartySizes(BOUNDED, "UTC", "18:30")).toBeNull();
    expect(slotPartySizes(BOUNDED, "UTC", "17:30")).toBeNull();
    expect(slotPartySizes(BOUNDED, "UTC", "19:00")).toBeNull();
  });
});

describe("partySizeFlags", () => {
  const seats = { name: "Table 1", minCovers: 2, capacity: 4, maxCovers: null };
  const base = {
    size: 3,
    bounds: { min: 2, max: 6 },
    table: seats,
    own: { slot: false, table: false },
  };

  it("flags nothing inside the slot's bounds and the table's range", () => {
    expect(partySizeFlags(base)).toEqual([]);
  });

  it("flags a size over the slot's bounds, and under them", () => {
    expect(partySizeFlags({ ...base, size: 7 })[0]).toEqual({ kind: "slot", min: 2, max: 6 });
    expect(partySizeFlags({ ...base, size: 1, table: null })).toEqual([
      { kind: "slot", min: 2, max: 6 },
    ]);
  });

  it("flags a size outside the table's covers, taking capacity when maxCovers is unset", () => {
    expect(partySizeFlags({ ...base, bounds: null, size: 5 })).toEqual([
      { kind: "table", name: "Table 1", min: 2, max: 4 },
    ]);
    expect(
      partySizeFlags({ ...base, bounds: null, size: 5, table: { ...seats, maxCovers: 6 } })
    ).toEqual([]);
  });

  it("flags both when both are outside", () => {
    expect(partySizeFlags({ ...base, size: 9 }).map((flag) => flag.kind)).toEqual([
      "slot",
      "table",
    ]);
  });

  it("never flags the reservation's own size on its own slot, nor on its own table", () => {
    const both = { slot: true, table: true };
    expect(partySizeFlags({ ...base, size: 9, own: both })).toEqual([]);
    const slotOnly = partySizeFlags({ ...base, size: 9, own: { slot: true, table: false } });
    expect(slotOnly.map((flag) => flag.kind)).toEqual(["table"]);
    const tableOnly = partySizeFlags({ ...base, size: 9, own: { slot: false, table: true } });
    expect(tableOnly.map((flag) => flag.kind)).toEqual(["slot"]);
  });

  it("flags nothing without a size, bounds or table to judge by", () => {
    expect(partySizeFlags({ ...base, size: null })).toEqual([]);
    expect(
      partySizeFlags({ size: 9, bounds: null, table: null, own: { slot: false, table: false } })
    ).toEqual([]);
  });
});
