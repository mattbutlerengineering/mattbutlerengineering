import { describe, expect, it } from "vitest";
import {
  TABLE_VALID_TRANSITIONS,
  type Reservation,
  type Table,
  type TableStatus,
} from "@mbe/types";
import { canMarkNoShow, canSeat, placesThatFit, tablesThatFit } from "./seating.js";

const TABLE_STATUSES = Object.keys(TABLE_VALID_TRANSITIONS) as TableStatus[];

function makeReservation(status: Reservation["status"]): Reservation {
  return { status } as Reservation;
}

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "t1",
    name: "T1",
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    status: "AVAILABLE",
    isActive: true,
    ...overrides,
  } as Table;
}

describe("canSeat", () => {
  const SEATABLE: Reservation["status"][] = ["PENDING", "CONFIRMED"];

  it.each(SEATABLE.flatMap((rs) => TABLE_STATUSES.map((ts) => [rs, ts] as const)))(
    "%s reservation on a %s table agrees with TABLE_VALID_TRANSITIONS",
    (rs, ts) => {
      const expected = TABLE_VALID_TRANSITIONS[ts].includes("OCCUPIED");
      expect(canSeat(makeReservation(rs), makeTable({ status: ts }))).toBe(expected);
    }
  );

  it("is only ever true when the table can transition to OCCUPIED", () => {
    for (const ts of TABLE_STATUSES) {
      if (canSeat(makeReservation("PENDING"), makeTable({ status: ts }))) {
        expect(TABLE_VALID_TRANSITIONS[ts]).toContain("OCCUPIED");
      }
    }
  });

  it("offers Seat Guest when the table is unknown (the server decides)", () => {
    expect(canSeat(makeReservation("PENDING"), undefined)).toBe(true);
  });

  it.each(["COMPLETED", "CANCELLED", "NO_SHOW"] as const)(
    "never offers it for a %s reservation",
    (status) => {
      expect(canSeat(makeReservation(status), makeTable())).toBe(false);
    }
  );
});

describe("a party that has left (#14683)", () => {
  const left = { ...makeReservation("CONFIRMED"), leftTableIds: ["t1"] };

  it("can be put back at its table until someone cleans it", () => {
    expect(canSeat(left, makeTable({ status: "DIRTY" }))).toBe(true);
    expect(canSeat(left, makeTable({ status: "READY" }))).toBe(false);
    expect(canSeat(left, makeTable({ id: "t2", status: "DIRTY" }))).toBe(false);
  });

  it("can still be a no-show: the wrong booking may have been seated (#15086)", () => {
    expect(canMarkNoShow(left)).toBe(true);
    expect(canMarkNoShow(makeReservation("CONFIRMED"))).toBe(true);
    expect(canMarkNoShow(makeReservation("PENDING"))).toBe(false);
  });
});

describe("placesThatFit (#15075)", () => {
  const seat = (id: string, over: Partial<Table> = {}) => makeTable({ id, name: id, ...over });
  const join = {
    id: "j",
    name: "Pair",
    tableIds: ["a", "b"],
    minSeats: 4,
    maxSeats: 8,
    isActive: true,
  };
  const ids = (tables: Table[], size: number, over = {}) =>
    placesThatFit(tables, [{ ...join, ...over }], size).map(({ id }) => id);

  it("offers single tables first, then tables that join", () => {
    expect(ids([seat("a"), seat("b")], 4)).toEqual(["a", "b", "j"]);
    expect(ids([seat("a"), seat("b")], 8)).toEqual(["j"]);
  });

  it.each([
    ["one table is in use", [seat("a"), seat("b", { status: "OCCUPIED" })], {}],
    ["one table is retired", [seat("a"), seat("b", { isActive: false })], {}],
    ["one table is not on the list", [seat("a")], {}],
    ["the join is switched off", [seat("a"), seat("b")], { isActive: false }],
    ["the party is too big", [seat("a"), seat("b")], { maxSeats: 7 }],
  ])("offers no join when %s", (_when, tables, over) => {
    expect(ids(tables, 8, over)).toEqual([]);
  });
});

describe("tablesThatFit", () => {
  const tables = [
    makeTable({ id: "a", capacity: 6 }),
    makeTable({ id: "b", capacity: 2 }),
    makeTable({ id: "c", capacity: 4 }),
    makeTable({ id: "d", capacity: 4, status: "OCCUPIED" }),
    makeTable({ id: "e", capacity: 4, status: "DIRTY" }),
  ];

  it("never offers an inactive (archived) table, even when it is AVAILABLE and big enough (#11181)", () => {
    const withArchived = [
      ...tables,
      makeTable({ id: "z", name: "T4 (archived)", capacity: 3, isActive: false }),
    ];
    expect(tablesThatFit(withArchived, 3).map((t) => t.id)).toEqual(["c", "a"]);
  });

  it("keeps seatable tables with enough capacity, smallest first", () => {
    expect(tablesThatFit(tables, 3).map((t) => t.id)).toEqual(["c", "a"]);
  });

  it("never offers an archived (inactive) table", () => {
    const archived = makeTable({ id: "arch", name: "T4 (archived)", isActive: false });
    const live = makeTable({ id: "live", isActive: true });
    expect(tablesThatFit([archived, live], 3).map((t) => t.id)).toEqual(["live"]);
  });

  it("never offers a 2-top with null maxCovers to a party of 12", () => {
    const twoTop = makeTable({ id: "two", capacity: 2, maxCovers: null });
    expect(tablesThatFit([twoTop], 12)).toEqual([]);
    expect(tablesThatFit([twoTop], 2)).toEqual([twoTop]);
  });

  it("honours maxCovers below capacity and minCovers above the party", () => {
    const capped = makeTable({ id: "capped", capacity: 8, maxCovers: 4 });
    const picky = makeTable({ id: "picky", capacity: 8, minCovers: 4 });
    expect(tablesThatFit([capped, picky], 5)).toEqual([picky]);
    expect(tablesThatFit([capped, picky], 2)).toEqual([capped]);
  });

  it("does not mutate its input", () => {
    const copy = [...tables];
    tablesThatFit(tables, 1);
    expect(tables).toEqual(copy);
  });
});
