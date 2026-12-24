import { describe, it, expect } from "vitest";
import type { FloorPlanProposalRow } from "@mbe/types";
import { checkProposalRows } from "./floor-plan-proposal-check.js";

const TABLE = {
  id: "t7",
  name: "T7",
  capacity: 4,
  shapeMetadata: { x: 100, y: 100, width: 80, height: 60, shape: "rectangle" },
};

const booking = (id: string, partySize: number, tableId = "t7") => ({
  id,
  tableId,
  guestName: "Ana Ruiz",
  date: new Date("2026-05-02T00:00:00Z"),
  startTime: new Date("2026-05-02T19:30:00Z"),
  partySize,
});

const target = { tableId: "t7", baseUpdatedAt: "2026-05-01T00:00:00.000Z" };
const remove: FloorPlanProposalRow = { op: "remove", ...target };
const move: FloorPlanProposalRow = { op: "update", ...target, x: 200 };
const seats = (n: number): FloorPlanProposalRow => ({ op: "update", ...target, seats: n });

describe("checkProposalRows", () => {
  const hold = (partySize: number) => ({ tableId: "t7", partySize });

  it.each([
    ["removing", remove],
    ["moving", move],
    ["cutting seats below the held party on", seats(2)],
  ])("blocks %s a table a guest is booking right now", (_label, row) => {
    expect(checkProposalRows([row], [TABLE], [], [hold(4)])).toEqual([
      { tableId: "t7", tableName: "T7", reason: "being_booked", bookings: [] },
    ]);
  });

  it("allows cutting seats that still fit the held party", () => {
    expect(checkProposalRows([seats(2)], [TABLE], [], [hold(2)])).toEqual([]);
  });

  it.each([
    ["removing", remove],
    ["moving", move],
  ])("blocks %s a table with upcoming bookings, listing every one", (_label, row) => {
    const blocked = checkProposalRows([row], [TABLE], [booking("r1", 2), booking("r2", 4)]);

    expect(blocked).toEqual([
      {
        tableId: "t7",
        tableName: "T7",
        reason: "has_upcoming",
        bookings: [
          {
            reservationId: "r1",
            guestName: "Ana Ruiz",
            date: "2026-05-02",
            startTime: "2026-05-02T19:30:00.000Z",
            partySize: 2,
          },
          expect.objectContaining({ reservationId: "r2", partySize: 4 }),
        ],
      },
    ]);
  });

  it.each([
    ["removing", remove],
    ["moving", move],
  ])("allows %s a table with no upcoming booking", (_label, row) => {
    expect(checkProposalRows([row], [TABLE], [booking("r1", 2, "other")])).toEqual([]);
  });

  it("does not call a row a move when the position is the one the table already has", () => {
    const same: FloorPlanProposalRow = { op: "update", ...target, x: 100, y: 100 };

    expect(checkProposalRows([same], [TABLE], [booking("r1", 2)])).toEqual([]);
  });

  it("blocks seats below an upcoming party size, listing only the parties that no longer fit", () => {
    const blocked = checkProposalRows(
      [seats(2)],
      [TABLE],
      [booking("r1", 4), booking("r2", 2), booking("r3", 3)]
    );

    expect(blocked).toEqual([
      expect.objectContaining({
        reason: "seats_below_party",
        bookings: [
          expect.objectContaining({ reservationId: "r1" }),
          expect.objectContaining({ reservationId: "r3" }),
        ],
      }),
    ]);
  });

  it.each([2, 3])("allows %i seats when every upcoming party is at or below it", (n) => {
    expect(checkProposalRows([seats(n)], [TABLE], [booking("r1", 2)])).toEqual([]);
  });

  it("allows adding seats to a table already over-booked", () => {
    expect(checkProposalRows([seats(5)], [TABLE], [booking("r1", 6)])).toEqual([]);
  });

  it("allows a rename of a booked table", () => {
    const rename: FloorPlanProposalRow = { op: "update", ...target, name: "Window 1" };

    expect(checkProposalRows([rename], [TABLE], [booking("r1", 4)])).toEqual([]);
  });

  it("ignores added tables", () => {
    const add: FloorPlanProposalRow = {
      op: "add",
      name: "T9",
      seats: 2,
      shape: "square",
      x: 40,
      y: 40,
      width: 60,
      height: 60,
    };

    expect(checkProposalRows([add], [TABLE], [booking("r1", 4)])).toEqual([]);
  });

  it.each([
    ["removing", remove, "has_upcoming"],
    ["moving", move, "has_upcoming"],
    ["shrinking", seats(2), "seats_below_party"],
  ] as const)(
    "blocks %s a secondary member table of an upcoming combination booking",
    (_label, row, expectedReason) => {
      const comboBooking = { ...booking("r-combo", 6, "t1"), occupiedTableIds: ["t1", "t7"] };
      expect(checkProposalRows([row], [TABLE], [comboBooking])).toEqual([
        expect.objectContaining({
          tableId: "t7",
          tableName: "T7",
          reason: expectedReason,
          bookings: [expect.objectContaining({ reservationId: "r-combo", partySize: 6 })],
        }),
      ]);
    }
  );

  it("blocks removing a secondary member table of an active combination hold", () => {
    const comboHold = { tableId: "t1", occupiedTableIds: ["t1", "t7"], partySize: 6 };
    expect(checkProposalRows([remove], [TABLE], [], [comboHold])).toEqual([
      { tableId: "t7", tableName: "T7", reason: "being_booked", bookings: [] },
    ]);
  });
});
