import { describe, expect, it } from "vitest";
import { occupiedTableIdsOf } from "./occupied-tables.js";

describe("occupiedTableIdsOf", () => {
  it("returns the table's own id when it has no combination", () => {
    expect(occupiedTableIdsOf({ tableId: "t1", combination: null })).toEqual(["t1"]);
  });

  it("returns an empty list when there is no table and no combination", () => {
    expect(occupiedTableIdsOf({ tableId: null })).toEqual([]);
  });

  it("includes every joined member alongside the table's own id", () => {
    expect(
      occupiedTableIdsOf({
        tableId: "t1",
        combination: { members: [{ tableId: "t2" }, { tableId: "t3" }] },
      })
    ).toEqual(["t1", "t2", "t3"]);
  });

  it("dedupes a member id that matches the table's own id", () => {
    expect(
      occupiedTableIdsOf({
        tableId: "t1",
        combination: { members: [{ tableId: "t1" }, { tableId: "t2" }] },
      })
    ).toEqual(["t1", "t2"]);
  });

  it("sorts the result regardless of input order", () => {
    expect(
      occupiedTableIdsOf({
        tableId: "t3",
        combination: { members: [{ tableId: "t1" }, { tableId: "t2" }] },
      })
    ).toEqual(["t1", "t2", "t3"]);
  });
});
