import { describe, expect, it } from "vitest";
import {
  validateFloorPlanPatch,
  type FloorPlanTableState,
  type FloorPlanPatch,
  type TableBooking,
} from "./floor-plan-patch.js";

const NOW = new Date("2026-12-18T12:00:00Z");

const tables: readonly FloorPlanTableState[] = [
  { id: "t1", name: "T1", seats: 4, section: "Patio", position: { x: 10, y: 10 } },
  { id: "t2", name: "T2", seats: 2, section: null, position: { x: 50, y: 10 } },
];

const booking = (over: Partial<TableBooking> = {}): TableBooking => ({
  id: "r1",
  tableId: "t1",
  guestName: "Ana",
  partySize: 4,
  startTime: new Date("2026-12-20T19:00:00Z"),
  status: "CONFIRMED",
  ...over,
});

const run = (patch: FloorPlanPatch, bookings: readonly TableBooking[] = []) =>
  validateFloorPlanPatch({ tables, bookings, patch, now: NOW });

describe("validateFloorPlanPatch", () => {
  it("returns a diff for add, update and remove without mutating input", () => {
    const snapshot = JSON.stringify(tables);
    const result = run({
      ops: [
        { op: "add", table: { name: "T3", seats: 6, section: "Bar", position: { x: 0, y: 0 } } },
        { op: "update", id: "t2", changes: { name: "T2b", seats: 3 } },
        { op: "remove", id: "t1" },
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.blocked).toEqual([]);
    expect(result.diff.map((d) => d.kind)).toEqual(["add", "update", "remove"]);
    expect(result.diff[1]).toMatchObject({
      kind: "update",
      id: "t2",
      before: { name: "T2", seats: 2 },
      after: { name: "T2b", seats: 3 },
    });
    expect(result.nextTables.map((t) => t.name)).toEqual(["T2b", "T3"]);
    expect(JSON.stringify(tables)).toBe(snapshot);
  });

  it("blocks removing a table with upcoming bookings and lists them", () => {
    const b = booking();
    const result = run({ ops: [{ op: "remove", id: "t1" }] }, [b]);
    expect(result.ok).toBe(false);
    expect(result.blocked).toEqual([
      { opIndex: 0, tableId: "t1", reason: "has-upcoming-bookings", bookings: [b] },
    ]);
  });

  it("blocks moving a table with upcoming bookings", () => {
    const result = run(
      { ops: [{ op: "update", id: "t1", changes: { position: { x: 99, y: 1 } } }] },
      [booking()]
    );
    expect(result.ok).toBe(false);
    expect(result.blocked[0]?.reason).toBe("has-upcoming-bookings");
  });

  it("allows renaming or re-sectioning a booked table", () => {
    const result = run(
      { ops: [{ op: "update", id: "t1", changes: { name: "Window", section: "Bar" } }] },
      [booking()]
    );
    expect(result.ok).toBe(true);
  });

  it("blocks seat reduction below an upcoming party size", () => {
    const result = run({ ops: [{ op: "update", id: "t1", changes: { seats: 3 } }] }, [
      booking({ partySize: 4 }),
    ]);
    expect(result.blocked[0]?.reason).toBe("seats-below-party-size");
  });

  it("ignores past, cancelled, completed and other-table bookings", () => {
    const result = run({ ops: [{ op: "remove", id: "t1" }] }, [
      booking({ id: "past", startTime: new Date("2026-12-01T19:00:00Z") }),
      booking({ id: "c", status: "CANCELLED" }),
      booking({ id: "d", status: "COMPLETED" }),
      booking({ id: "n", status: "NO_SHOW" }),
      booking({ id: "o", tableId: "t2" }),
    ]);
    expect(result.ok).toBe(true);
  });

  it("rejects unknown ids, duplicate names and bad seats as invalid", () => {
    const result = run({
      ops: [
        { op: "remove", id: "nope" },
        { op: "add", table: { name: "t2", seats: 4, section: null, position: { x: 0, y: 0 } } },
        { op: "update", id: "t1", changes: { seats: 0 } },
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.invalid.map((i) => i.code)).toEqual([
      "unknown-table",
      "duplicate-name",
      "invalid-seats",
    ]);
  });

  it("rejects an empty patch", () => {
    const result = run({ ops: [] });
    expect(result.ok).toBe(false);
    expect(result.invalid[0]?.code).toBe("empty-patch");
  });
});
