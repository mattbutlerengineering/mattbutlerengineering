import { describe, it, expect } from "vitest";
import type { TimeSlot } from "@mbe/types";
import { dateOptions, startTimeOptions, offeredTableIds } from "./edit-slot-options.js";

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
