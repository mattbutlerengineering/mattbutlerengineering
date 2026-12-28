import { describe, expect, it } from "vitest";
import { heldTableTakes, withHeldTable } from "./own-table.js";

const table = { id: "t1", capacity: 4, minCovers: 2, maxCovers: null };
const other = { ...table, id: "t2" };

describe("heldTableTakes (#14523)", () => {
  it.each([
    [6, 6, true],
    [6, 5, true],
    [6, 7, false],
    [6, 4, false],
    [6, 1, false],
    [1, 1, true],
  ])("held for %i, asked for %i: %s", (held, asked, expected) => {
    expect(heldTableTakes(table, held, asked)).toBe(expected);
  });
});

describe("withHeldTable (#14523)", () => {
  const snapshot = { tables: [table, other], timezone: "UTC" };

  it("lets only the booking's own table take its party", () => {
    expect(withHeldTable(snapshot, { tableId: "t1", partySize: 6 }, 6)).toEqual({
      tables: [{ ...table, maxCovers: 6 }, other],
      timezone: "UTC",
    });
  });

  it("lowers the minimum for a party smaller than the table usually takes", () => {
    const { tables } = withHeldTable(snapshot, { tableId: "t1", partySize: 1 }, 1);
    expect(tables[0]).toEqual({ ...table, minCovers: 1, maxCovers: 4 });
  });

  it("changes nothing without a held table, or for a party it would not take", () => {
    expect(withHeldTable(snapshot, null, 6)).toBe(snapshot);
    expect(withHeldTable(snapshot, { tableId: "t1", partySize: 6 }, 7)).toEqual(snapshot);
  });
});
