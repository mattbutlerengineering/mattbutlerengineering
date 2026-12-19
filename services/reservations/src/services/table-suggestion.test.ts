import { describe, it, expect } from "vitest";
import { suggestTables, type SuggestionTable, type SuggestionBooking } from "./table-suggestion.js";

const MIN = 60_000;
const AT = Date.UTC(2026, 11, 18, 19, 0);

function table(over: Partial<SuggestionTable> & { id: string }): SuggestionTable {
  return {
    name: over.id,
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    sectionId: null,
    priority: 0,
    busyUntil: null,
    ...over,
  };
}

function booking(tableId: string, startOffsetMin: number, lenMin = 90): SuggestionBooking {
  return {
    tableId,
    startMs: AT + startOffsetMin * MIN,
    endMs: AT + (startOffsetMin + lenMin) * MIN,
  };
}

const base = { partySize: 2, atMs: AT, durationMin: 90, bufferMin: 15 };

describe("suggestTables", () => {
  it("prefers the table with the fewest wasted seats and labels pick and runner-up", () => {
    const result = suggestTables({
      ...base,
      tables: [
        table({ id: "big", capacity: 6 }),
        table({ id: "two", capacity: 2 }),
        table({ id: "four", capacity: 4 }),
      ],
      bookings: [],
    });
    expect(result.map((s) => s.tableId)).toEqual(["two", "four", "big"]);
    expect(result.map((s) => s.rank)).toEqual(["pick", "runner-up", "other"]);
    expect(result[0]?.reason).toBe("Exact fit for 2");
  });

  it("excludes tables outside their cover range, inactive-busy tables and overlapping bookings", () => {
    const result = suggestTables({
      ...base,
      partySize: 3,
      tables: [
        table({ id: "tiny", capacity: 2 }),
        table({ id: "minTooHigh", capacity: 6, minCovers: 4 }),
        table({ id: "maxTooLow", capacity: 6, maxCovers: 2 }),
        table({ id: "busy", capacity: 4, busyUntil: AT + 30 * MIN }),
        table({ id: "booked", capacity: 4 }),
        table({ id: "ok", capacity: 4 }),
      ],
      bookings: [booking("booked", 60)],
    });
    expect(result.map((s) => s.tableId)).toEqual(["ok"]);
  });

  it("penalises a table whose next booking leaves less than the buffer", () => {
    const result = suggestTables({
      ...base,
      tables: [table({ id: "tight", capacity: 2 }), table({ id: "roomy", capacity: 4 })],
      bookings: [booking("tight", 100)],
    });
    expect(result[0]?.tableId).toBe("roomy");
    const tight = result.find((s) => s.tableId === "tight");
    expect(tight?.reason).toContain("next booking in 10 min");
  });

  it("spreads parties across sections when fit is equal", () => {
    const result = suggestTables({
      ...base,
      tables: [
        table({ id: "a1", sectionId: "A" }),
        table({ id: "b1", sectionId: "B" }),
        table({ id: "a2", sectionId: "A" }),
      ],
      bookings: [booking("a2", -30)],
    });
    expect(result[0]?.tableId).toBe("b1");
    expect(result[0]?.reason).toContain("lighter section");
  });

  it("breaks remaining ties by priority then name, and returns [] when nothing fits", () => {
    const tied = suggestTables({
      ...base,
      tables: [
        table({ id: "t2", name: "T2" }),
        table({ id: "t1", name: "T1", priority: 5 }),
        table({ id: "t3", name: "T0" }),
      ],
      bookings: [],
    });
    expect(tied.map((s) => s.tableId)).toEqual(["t1", "t3", "t2"]);
    expect(
      suggestTables({ ...base, partySize: 99, tables: [table({ id: "x" })], bookings: [] })
    ).toEqual([]);
  });

  it("does not mutate its inputs", () => {
    const tables = Object.freeze([table({ id: "a" }), table({ id: "b", capacity: 2 })]);
    const bookings = Object.freeze([booking("a", 200)]);
    expect(() => suggestTables({ ...base, tables, bookings })).not.toThrow();
  });
});
