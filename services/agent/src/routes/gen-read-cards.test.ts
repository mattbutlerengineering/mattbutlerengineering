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

  it("shows each reservation as guest, time, party and status, and no contact details", () => {
    const reservation = {
      id: "r1",
      guestName: "Ana Silva",
      guestEmail: "ana@example.com",
      guestPhone: "555-0100",
      notes: "nut allergy",
      localTime: "19:30",
      partySize: 4,
      status: "CONFIRMED",
      table: { name: "Table 5" },
    };
    for (const tool of ["list_today_reservations", "lookup_reservation"]) {
      const card = describeReadResult(tool, {
        reservations: [
          reservation,
          { ...reservation, id: "r2", guestName: null, status: "NO_SHOW" },
        ],
      });
      expect(card?.title).toBe("Reservations");
      expect(card?.fields).toEqual([
        {
          field: "reservation-0",
          kind: "text",
          label: "Ana Silva",
          value: "19:30, party of 4, confirmed, Table 5",
        },
        {
          field: "reservation-1",
          kind: "text",
          label: "Walk-in",
          value: "19:30, party of 4, no show, Table 5",
        },
      ]);
      expect(JSON.stringify(card)).not.toMatch(/ana@example|555-0100|allergy/);
    }
  });

  it("says plainly when there are no reservations", () => {
    expect(describeReadResult("lookup_reservation", { reservations: [] })?.fields).toEqual([
      { field: "reservations", kind: "text", label: "Reservations", value: "None found" },
    ]);
  });

  it("shows each table with its status in plain words", () => {
    const card = describeReadResult("get_table_status", {
      tables: [
        { name: "Table 1", status: "AVAILABLE", capacity: 2 },
        { name: "Table 2", status: "DIRTY", capacity: 4 },
      ],
    });
    expect(card?.title).toBe("Tables");
    expect(card?.fields).toEqual([
      { field: "table-0", kind: "text", label: "Table 1", value: "Available, seats 2" },
      { field: "table-1", kind: "text", label: "Table 2", value: "Needs bussing, seats 4" },
    ]);
  });

  it("makes no card for a failed read, an unmapped tool, or a malformed result", () => {
    expect(describeReadResult("list_tonight_changes", { error: "Couldn't read" })).toBeUndefined();
    expect(describeReadResult("list_closures", { changes: [] })).toBeUndefined();
    expect(describeReadResult("list_tonight_changes", "nope")).toBeUndefined();
    expect(describeReadResult("toString", {})).toBeUndefined();
  });
});
