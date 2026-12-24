import { describe, it, expect } from "vitest";
import type { Reservation, Table } from "@mbe/types";
import { sortTimelineTables } from "./sortTimelineTables.js";

function table(id: string): Pick<Table, "id"> {
  return { id };
}

function reservation(
  id: string,
  tableId: string,
  extra: Partial<Pick<Reservation, "combinedTableIds">> = {}
): Pick<Reservation, "tableId" | "combinedTableIds"> {
  void id;
  return { tableId, ...extra };
}

describe("sortTimelineTables", () => {
  it("returns the same array reference and order when there are no reservations", () => {
    const tables = [table("t1"), table("t2"), table("t3")];
    const result = sortTimelineTables(tables, []);
    expect(result).toBe(tables);
    expect(result.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("returns the same array reference when there are zero or one tables", () => {
    const empty: Pick<Table, "id">[] = [];
    expect(sortTimelineTables(empty, [reservation("r1", "t1")])).toBe(empty);

    const single = [table("t1")];
    expect(sortTimelineTables(single, [reservation("r1", "t1")])).toBe(single);
  });

  it("moves tables with reservations above empty tables while preserving relative order in each group", () => {
    const tables = [table("t1"), table("t2"), table("t3"), table("t4"), table("t5")];
    const reservations = [
      reservation("r1", "t4"),
      reservation("r2", "t2"),
      reservation("r3", "t4"),
    ];

    const result = sortTimelineTables(tables, reservations);

    // Reserved in original table order: t2, t4. Unreserved in original table order: t1, t3, t5.
    expect(result.map((t) => t.id)).toEqual(["t2", "t4", "t1", "t3", "t5"]);
    // Does not mutate input array.
    expect(tables.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
  });

  it("returns the original array reference when tables are already partitioned", () => {
    const tables = [table("t1"), table("t2"), table("t3")];
    const reservations = [reservation("r1", "t1"), reservation("r2", "t2")];
    expect(sortTimelineTables(tables, reservations)).toBe(tables);
  });

  it("returns the original array reference when all reservations are for unknown tables", () => {
    const tables = [table("t1"), table("t2")];
    const reservations = [reservation("r1", "other-table")];
    expect(sortTimelineTables(tables, reservations)).toBe(tables);
  });

  it("treats all constituent combinedTableIds as reserved", () => {
    const tables = [table("t1"), table("t2"), table("t3"), table("t4")];
    const reservations = [reservation("r1", "t2", { combinedTableIds: ["t2", "t4"] })];

    const result = sortTimelineTables(tables, reservations);
    expect(result.map((t) => t.id)).toEqual(["t2", "t4", "t1", "t3"]);
  });
});
