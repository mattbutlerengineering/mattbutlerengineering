import { describe, it, expect } from "vitest";
import { describeReadResult } from "./gen-read-cards.js";

describe("describeReadResult", () => {
  it("shows each tonight change as a read-only text field, labelled in staff words", () => {
    const card = describeReadResult("list_tonight_changes", {
      changes: [
        { change: "close_early", closeAt: "9:30 PM", service: "Dinner" },
        { change: "block_tables", tables: ["T1", "T2"], from: "7:00 PM", to: "8:00 PM" },
        { change: "pacing", covers: 12 },
        { change: "pause_online" },
      ],
      undoable: { summary: "Closed early at 9:30 PM", at: "2026-12-05T20:00:00Z" },
    });
    expect(card?.title).toBe("Tonight's changes");
    expect(card?.fields).toEqual([
      { field: "change-0", kind: "text", label: "Close early", value: "9:30 PM, Dinner" },
      {
        field: "change-1",
        kind: "text",
        label: "Block tables",
        value: "T1, T2, 7:00 PM to 8:00 PM",
      },
      { field: "change-2", kind: "text", label: "Cap covers per slot", value: "12" },
      { field: "change-3", kind: "text", label: "Pause online booking", value: "In force" },
      { field: "undoable", kind: "text", label: "Can undo", value: "Closed early at 9:30 PM" },
    ]);
  });

  it("says plainly when nothing is in force", () => {
    const card = describeReadResult("list_tonight_changes", { changes: [], undoable: null });
    expect(card?.fields).toEqual([
      { field: "changes", kind: "text", label: "Tonight", value: "No changes in force" },
    ]);
  });

  describe("reservation reads", () => {
    const rows = [
      {
        id: "r1",
        guestName: "Ana Silva",
        guestEmail: "ana@example.com",
        guestPhone: "+15550100",
        notes: "Allergic to nuts",
        partySize: 4,
        status: "CONFIRMED",
        startTime: "2026-12-06T03:30:00Z",
        localTime: "19:30",
        localDateTime: "Sat, Dec 5, 7:30 PM",
        table: { name: "T5" },
      },
      {
        id: "r2",
        guestName: null,
        partySize: 2,
        status: "NO_SHOW",
        localDateTime: "Sat, Dec 5, 8:00 PM",
      },
    ];

    it.each(["lookup_reservation", "list_today_reservations"])(
      "%s shows one text field per booking and nothing beyond the allowlist",
      (tool) => {
        const card = describeReadResult(tool, { reservations: rows });
        expect(card?.title).toBe("Reservations");
        expect(card?.fields).toEqual([
          {
            field: "reservation-0",
            kind: "text",
            label: "Ana Silva",
            value: "Sat, Dec 5, 7:30 PM, party of 4, Confirmed, T5",
          },
          {
            field: "reservation-1",
            kind: "text",
            label: "Walk-in",
            value: "Sat, Dec 5, 8:00 PM, party of 2, No-show",
          },
        ]);
        const text = JSON.stringify(card);
        for (const secret of ["ana@example.com", "+15550100", "nuts", "r1"]) {
          expect(text).not.toContain(secret);
        }
      }
    );

    it("says plainly when there are no bookings", () => {
      expect(describeReadResult("list_today_reservations", { reservations: [] })?.fields).toEqual([
        {
          field: "reservations",
          kind: "text",
          label: "Reservations",
          value: "No reservations found",
        },
      ]);
    });
  });

  describe("get_table_status", () => {
    it("shows each table's name, status and seats only", () => {
      const card = describeReadResult("get_table_status", {
        tables: [
          { id: "t1", name: "T1", status: "AVAILABLE", capacity: 4, venueId: "v1" },
          { id: "t2", name: "Booth 2", status: "DIRTY", capacity: 2, location: "patio" },
        ],
      });
      expect(card?.title).toBe("Table status");
      expect(card?.fields).toEqual([
        { field: "table-0", kind: "text", label: "T1", value: "Available, seats 4" },
        { field: "table-1", kind: "text", label: "Booth 2", value: "Needs bussing, seats 2" },
      ]);
    });

    it("makes no card for a malformed result", () => {
      expect(describeReadResult("get_table_status", { tables: "x" })).toBeUndefined();
      expect(describeReadResult("lookup_reservation", {})).toBeUndefined();
    });
  });

  it("makes no card for a failed read, an unmapped tool, or a malformed result", () => {
    expect(describeReadResult("list_tonight_changes", { error: "Couldn't read" })).toBeUndefined();
    expect(describeReadResult("list_closures", { changes: [] })).toBeUndefined();
    expect(describeReadResult("list_tonight_changes", "nope")).toBeUndefined();
    expect(describeReadResult("toString", {})).toBeUndefined();
  });
});
