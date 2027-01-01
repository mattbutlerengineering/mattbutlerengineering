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

  it("holds the members of a free joining combination for a called party from offers and reseats (#15713)", () => {
    const twoTop = (id: string, status: "AVAILABLE" | "OCCUPIED" = "AVAILABLE") => ({
      id,
      name: id,
      capacity: 2,
      minCovers: 1,
      maxCovers: 2,
      isActive: true,
      status,
    });
    const fourTop = (id: string) => ({
      id,
      name: id,
      capacity: 4,
      minCovers: 1,
      maxCovers: 4,
      isActive: true,
      status: "AVAILABLE" as const,
    });
    const entry = (id: string, status: "waiting" | "notified", partySize: number, at: string) => ({
      id,
      status,
      partySize,
      guestName: id,
      createdAt: at,
    });
    const comboAB = { minSeats: 3, maxSeats: 4, tableIds: ["A", "B"] };
    const called4 = entry("alice", "notified", 4, "2026-11-24T18:20:00.000Z");
    const waiting2 = entry("bob", "waiting", 2, "2026-11-24T18:50:00.000Z");

    // 4-top called party with free joining 2-tops A + B blocks offering A (or B) to a waiting 2-top.
    const blocked = buildLiveSnapshot(
      input({
        tables: [twoTop("A"), twoTop("B")],
        combinations: [comboAB],
        waitlist: [called4, waiting2],
      })
    );
    expect(proposeMoves(blocked.state, blocked.at)).toEqual([]);

    // A third free 2-top C is still offered to the waiting 2-top.
    const withExtra = buildLiveSnapshot(
      input({
        tables: [twoTop("A"), twoTop("B"), twoTop("C")],
        combinations: [comboAB],
        waitlist: [called4, waiting2],
      })
    );
    expect(proposeMoves(withExtra.state, withExtra.at)).toMatchObject([
      { kind: "waitlist_offer", entryId: "bob", tableId: "C" },
    ]);

    // Reseats cannot move a booked 2-top onto either member of the held combination A + B.
    const reseatBlocked = buildLiveSnapshot(
      input({
        tables: [twoTop("A"), twoTop("B"), fourTop("T4")],
        combinations: [comboAB],
        reservations: [reservation("r1", "CONFIRMED", "T4", "2026-11-24T20:00:00.000Z")],
        waitlist: [called4, entry("carol", "waiting", 4, "2026-11-24T18:50:00.000Z")],
      })
    );
    expect(proposeMoves(reseatBlocked.state, reseatBlocked.at)).toEqual([]);

    // If a single free 4-top fits the called 4-top, it holds the 4-top and leaves A + B free.
    const singleFits = buildLiveSnapshot(
      input({
        tables: [twoTop("A"), twoTop("B"), fourTop("T4")],
        combinations: [comboAB],
        waitlist: [called4, waiting2],
      })
    );
    expect(proposeMoves(singleFits.state, singleFits.at)).toMatchObject([
      { kind: "waitlist_offer", entryId: "bob", tableId: "A" },
    ]);

    // If one member of A + B is occupied, the combination is not free and A can be offered to the 2-top.
    const brokenCombo = buildLiveSnapshot(
      input({
        tables: [twoTop("A"), twoTop("B", "OCCUPIED")],
        combinations: [comboAB],
        waitlist: [called4, waiting2],
      })
    );
    expect(proposeMoves(brokenCombo.state, brokenCombo.at)).toMatchObject([
      { kind: "waitlist_offer", entryId: "bob", tableId: "A" },
    ]);
  });
});
