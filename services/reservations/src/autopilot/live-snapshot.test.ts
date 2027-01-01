import { describe, expect, it } from "vitest";
import { harmReason } from "./replay/rules.js";
import { buildLiveSnapshot, type LiveSnapshotInput } from "./live-snapshot.js";
import { proposeMoves } from "./proposal-engine.js";

const NOW = "2026-11-24T19:00:00.000Z";

function input(overrides: Partial<LiveSnapshotInput> = {}): LiveSnapshotInput {
  return {
    now: NOW,
    tables: [
      {
        id: "T1",
        name: "Table 1",
        capacity: 2,
        minCovers: 1,
        maxCovers: 2,
        isActive: true,
        status: "AVAILABLE",
      },
      {
        id: "T2",
        name: "Table 2",
        capacity: 6,
        minCovers: 2,
        maxCovers: 6,
        isActive: true,
        status: "OCCUPIED",
      },
    ],
    reservations: [],
    waitlist: [],
    ...overrides,
  };
}

function reservation(
  id: string,
  status: LiveSnapshotInput["reservations"][number]["status"],
  tableId: string,
  startTime: string
) {
  return {
    id,
    status,
    tableId,
    partySize: 2,
    startTime,
    endTime: "2026-11-24T21:00:00.000Z",
    guestName: "Lee",
  };
}

describe("buildLiveSnapshot reservation phase mapping", () => {
  const phase = (r: ReturnType<typeof reservation>, arrived?: readonly string[]) =>
    buildLiveSnapshot(input({ reservations: [r], arrivedReservationIds: arrived })).state
      .reservations[0]!.phase;

  it("maps PENDING and CONFIRMED on a free table to booked", () => {
    expect(phase(reservation("r", "PENDING", "T1", "2026-11-24T20:00:00.000Z"))).toBe("booked");
    expect(phase(reservation("r", "CONFIRMED", "T1", "2026-11-24T20:00:00.000Z"))).toBe("booked");
  });

  it("maps a started CONFIRMED reservation on an OCCUPIED table to seated", () => {
    expect(phase(reservation("r", "CONFIRMED", "T2", "2026-11-24T18:30:00.000Z"))).toBe("seated");
  });

  it("keeps a future booking on an OCCUPIED table booked (the previous party is still there)", () => {
    expect(phase(reservation("r", "CONFIRMED", "T2", "2026-11-24T20:30:00.000Z"))).toBe("booked");
  });

  it("frees a table whose booking is over, unless its party may still sit there (#14832)", () => {
    const lunch = (tableId: string) => ({
      ...reservation("r", "CONFIRMED", tableId, "2026-11-24T17:00:00.000Z"),
      endTime: "2026-11-24T18:15:00.000Z",
    });
    expect(phase(lunch("T1"))).toBe("done");
    expect(phase(lunch("T1"), ["r"])).toBe("done");
    expect(phase(lunch("T2"))).toBe("seated");
  });

  it("counts a party that has left as done before its booking is completed (#14683)", () => {
    const left = {
      ...reservation("r1", "CONFIRMED", "T1", "2026-11-24T18:00:00.000Z"),
      hasLeft: true,
    };
    const { state } = buildLiveSnapshot(input({ reservations: [left] }));
    expect(state.reservations[0]!.phase).toBe("done");
  });

  it("maps COMPLETED, CANCELLED and NO_SHOW to done", () => {
    for (const status of ["COMPLETED", "CANCELLED", "NO_SHOW"] as const) {
      expect(phase(reservation("r", status, "T1", "2026-11-24T18:00:00.000Z"))).toBe("done");
    }
  });

  it("maps a booked reservation the host marked arrived to arrived", () => {
    expect(phase(reservation("r", "CONFIRMED", "T1", "2026-11-24T19:00:00.000Z"), ["r"])).toBe(
      "arrived"
    );
  });
});

describe("buildLiveSnapshot waitlist and tables", () => {
  it("maps waiting to waiting with minutes waited, notified/seated to seated, and drops expired/cancelled", () => {
    const base = { guestName: "Garcia", partySize: 6 };
    const { state, at } = buildLiveSnapshot(
      input({
        waitlist: [
          { ...base, id: "a", status: "waiting", createdAt: "2026-11-24T18:35:00.000Z" },
          { ...base, id: "b", status: "notified", createdAt: "2026-11-24T18:35:00.000Z" },
          { ...base, id: "c", status: "seated", createdAt: "2026-11-24T18:35:00.000Z" },
          { ...base, id: "d", status: "expired", createdAt: "2026-11-24T18:35:00.000Z" },
          { ...base, id: "e", status: "cancelled", createdAt: "2026-11-24T18:35:00.000Z" },
        ],
      })
    );
    expect(state.waitlist.map((w) => [w.id, w.status])).toEqual([
      ["a", "waiting"],
      ["b", "seated"],
      ["c", "seated"],
    ]);
    expect(at - state.waitlist[0]!.joinedAt!).toBe(25);
    expect(state.waitlist[0]!.label).toBe("Garcia");
  });

  it("carries table names and statuses", () => {
    const { state } = buildLiveSnapshot(input());
    expect(state.tables.map((t) => [t.id, t.name, t.status])).toEqual([
      ["T1", "Table 1", "AVAILABLE"],
      ["T2", "Table 2", "OCCUPIED"],
    ]);
  });

  it("does not mutate its input", () => {
    const i = input({
      reservations: [reservation("r", "CONFIRMED", "T1", "2026-11-24T20:00:00.000Z")],
    });
    const copy = structuredClone(i);
    buildLiveSnapshot(i);
    expect(i).toEqual(copy);
  });
});

describe("live snapshot to proposals", () => {
  it("proposes a legal offer for a waiting party from live-shaped data", () => {
    const { state, at } = buildLiveSnapshot(
      input({
        waitlist: [
          {
            id: "w1",
            status: "waiting",
            partySize: 2,
            guestName: "the Garcias",
            createdAt: "2026-11-24T18:35:00.000Z",
          },
        ],
      })
    );
    const out = proposeMoves(state, at);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "waitlist_offer", entryId: "w1", tableId: "T1" });
    expect(harmReason(state, out[0]!)).toBeNull();
    expect(out[0]!.reason).toContain("Table 1");
  });

  it("holds a called party's table back from offers to the rest of the line", () => {
    const table = { minCovers: 1, maxCovers: 4, capacity: 4, isActive: true };
    const entry = (id: string, status: "waiting" | "notified", partySize: number, at: string) => ({
      id,
      status,
      partySize,
      guestName: id,
      createdAt: at,
    });
    const alice = entry("alice", "notified", 4, "2026-11-24T18:20:00.000Z");
    const bob = entry("bob", "waiting", 2, "2026-11-24T18:50:00.000Z");
    const offers = (tableIds: string[]) => {
      const { state, at } = buildLiveSnapshot(
        input({
          tables: tableIds.map((id) => ({
            ...table,
            id,
            name: id,
            status: "AVAILABLE" as const,
          })),
          waitlist: [alice, bob],
        })
      );
      return proposeMoves(state, at);
    };

    expect(offers(["T1"])).toEqual([]);
    expect(offers(["T1", "T2"])).toMatchObject([{ entryId: "bob", tableId: "T2" }]);
  });

  it("moves no booking onto the table held for a called party", () => {
    const table = (id: string, capacity: number) => ({
      id,
      name: id,
      capacity,
      minCovers: 1,
      maxCovers: capacity,
      isActive: true,
      status: "AVAILABLE" as const,
    });
    const entry = (id: string, status: "waiting" | "notified", partySize: number) => ({
      id,
      status,
      partySize,
      guestName: id,
      createdAt: "2026-11-24T18:35:00.000Z",
    });
    const moves = (called: ReturnType<typeof entry>[]) => {
      const { state, at } = buildLiveSnapshot(
        input({
          tables: [table("T2", 2), table("T4", 4)],
          reservations: [reservation("r", "CONFIRMED", "T4", "2026-11-24T20:00:00.000Z")],
          waitlist: [...called, entry("bob", "waiting", 4)],
        })
      );
      return proposeMoves(state, at);
    };

    expect(moves([])).toMatchObject([{ kind: "reseat", toTableId: "T2" }]);
    expect(moves([entry("alice", "notified", 2)])).toEqual([]);
  });

  describe("a called party that only fits tables that join (#15713)", () => {
    const table = (
      id: string,
      capacity: number,
      status: "AVAILABLE" | "OCCUPIED" = "AVAILABLE"
    ) => ({
      id,
      name: id,
      capacity,
      minCovers: 1,
      maxCovers: capacity,
      isActive: true,
      status,
    });
    const entry = (id: string, status: "waiting" | "notified", partySize: number) => ({
      id,
      status,
      partySize,
      guestName: id,
      createdAt: "2026-11-24T18:35:00.000Z",
    });
    const pair = { minSeats: 3, maxSeats: 4, tableIds: ["A", "B"] };
    const moves = (overrides: Partial<LiveSnapshotInput>) => {
      const { state, at } = buildLiveSnapshot(
        input({
          tables: [table("A", 2), table("B", 2)],
          combinations: [pair],
          waitlist: [entry("alice", "notified", 4), entry("bob", "waiting", 2)],
          ...overrides,
        })
      );
      return proposeMoves(state, at);
    };

    it("keeps every table of the pair from the rest of the line", () => {
      expect(moves({})).toEqual([]);
      expect(moves({ tables: [table("A", 2), table("B", 2), table("C", 2)] })).toMatchObject([
        { entryId: "bob", tableId: "C" },
      ]);
    });

    it("moves no booking onto either table of the pair", () => {
      const floor = {
        tables: [table("A", 2), table("B", 2), table("T6", 6)],
        reservations: [
          {
            ...reservation("r", "CONFIRMED", "T6", "2026-11-24T20:00:00.000Z"),
            partySize: 2,
          },
        ],
      };
      const cat = entry("cat", "waiting", 6);
      expect(moves({ ...floor, waitlist: [cat] })).toMatchObject([{ kind: "reseat" }]);
      expect(moves({ ...floor, waitlist: [entry("alice", "notified", 4), cat] })).toEqual([]);
    });

    it("offers the pair's tables when the called party has a single table that fits", () => {
      const tables = [table("A", 2), table("B", 2), table("T4", 4)];
      expect(moves({ tables })).toMatchObject([{ entryId: "bob", tableId: "A" }]);
    });

    it("holds nothing when one table of the pair is taken, or the pair is the wrong size", () => {
      const free = [{ entryId: "bob", tableId: "A" }];
      expect(moves({ tables: [table("A", 2), table("B", 2, "OCCUPIED")] })).toMatchObject(free);
      expect(moves({ combinations: [{ ...pair, maxSeats: 3 }] })).toMatchObject(free);
    });

    it("holds a second pair for the second called party, smallest first", () => {
      const tables = ["A", "B", "C", "D", "E"].map((id) => table(id, 2));
      const combinations = [{ ...pair, maxSeats: 6, tableIds: ["C", "D"] }, pair];
      const [alice, ann] = ["alice", "ann"].map((id) => entry(id, "notified", 4));
      const bob = entry("bob", "waiting", 2);
      expect(moves({ tables, combinations, waitlist: [alice!, bob] })).toMatchObject([
        { entryId: "bob", tableId: "C" },
      ]);
      expect(moves({ tables, combinations, waitlist: [alice!, ann!, bob] })).toMatchObject([
        { entryId: "bob", tableId: "E" },
      ]);
    });
  });

  it("blocks waitlist offers on secondary member tables of a table-combination reservation", () => {
    const { state, at } = buildLiveSnapshot({
      now: NOW,
      tables: [
        {
          id: "T1",
          name: "Table 1",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          status: "AVAILABLE",
        },
        {
          id: "T2",
          name: "Table 2",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          status: "AVAILABLE",
        },
      ],
      reservations: [
        {
          ...reservation("r-combo", "CONFIRMED", "T1", "2026-11-24T20:00:00.000Z"),
          partySize: 6,
          occupiedTableIds: ["T1", "T2"],
        },
      ],
      waitlist: [
        {
          id: "w1",
          status: "waiting",
          partySize: 4,
          guestName: "Patel",
          createdAt: "2026-11-24T18:35:00.000Z",
        },
      ],
    });

    expect(proposeMoves(state, at)).toEqual([]);
    expect(harmReason(state, { kind: "waitlist_offer", entryId: "w1", tableId: "T2" })).toContain(
      "r-combo"
    );
  });

  it("refuses reseating a multi-table combination reservation onto a single table", () => {
    const { state } = buildLiveSnapshot({
      now: NOW,
      tables: [
        {
          id: "T1",
          name: "Table 1",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          status: "AVAILABLE",
        },
        {
          id: "T2",
          name: "Table 2",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          status: "AVAILABLE",
        },
        {
          id: "T3",
          name: "Table 3",
          capacity: 2,
          minCovers: 1,
          maxCovers: 2,
          isActive: true,
          status: "AVAILABLE",
        },
      ],
      reservations: [
        {
          ...reservation("r-combo", "CONFIRMED", "T1", "2026-11-24T20:00:00.000Z"),
          partySize: 2,
          occupiedTableIds: ["T1", "T2"],
        },
      ],
      waitlist: [],
    });

    expect(harmReason(state, { kind: "reseat", reservationId: "r-combo", toTableId: "T3" })).toBe(
      "reservation spans a table combination"
    );
  });

  it("maps a started combination reservation to seated when a secondary member table is OCCUPIED", () => {
    const { state } = buildLiveSnapshot({
      now: NOW,
      tables: [
        {
          id: "T1",
          name: "Table 1",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          status: "AVAILABLE",
        },
        {
          id: "T2",
          name: "Table 2",
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          isActive: true,
          status: "OCCUPIED",
        },
      ],
      reservations: [
        {
          ...reservation("r-combo", "CONFIRMED", "T1", "2026-11-24T18:30:00.000Z"),
          partySize: 6,
          occupiedTableIds: ["T1", "T2"],
        },
      ],
      waitlist: [],
    });

    expect(state.reservations[0]!.phase).toBe("seated");
  });
});
