import { describe, it, expect } from "vitest";
import {
  inferGuestUsualTableId,
  suggestTables,
  type SuggestBooking,
  type SuggestGuestPreference,
  type SuggestTableCandidate,
} from "./suggest-table.js";

const AT = new Date("2026-12-15T18:00:00Z");

const minutesAfter = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000);

function makeTable(
  overrides: Partial<SuggestTableCandidate> & { id: string }
): SuggestTableCandidate {
  return {
    name: overrides.id.toUpperCase(),
    tableNumber: overrides.id.toUpperCase(),
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    isActive: true,
    status: "AVAILABLE",
    sectionId: null,
    priority: 0,
    features: [],
    ...overrides,
  };
}

function makeBooking(
  overrides: Partial<SuggestBooking> & {
    id: string;
    tableId: string;
    startMin: number;
    endMin: number;
  }
): SuggestBooking {
  const { startMin, endMin, ...rest } = overrides;
  return {
    partySize: 2,
    status: "CONFIRMED",
    ...rest,
    startTime: minutesAfter(startMin),
    endTime: minutesAfter(endMin),
  };
}

describe("suggestTables", () => {
  describe("eligibility and wasted seats", () => {
    it("ranks exact fit above tables with wasted seats and returns top pick + runner-up by default", () => {
      const tables = [
        makeTable({ id: "t6", capacity: 6 }),
        makeTable({ id: "t2", capacity: 2 }),
        makeTable({ id: "t4", capacity: 4 }),
        makeTable({ id: "t8", capacity: 8 }),
      ];

      const result = suggestTables({ tables, partySize: 4, at: AT });

      expect(result).toHaveLength(2);
      expect(result[0]!.tableId).toBe("t4");
      expect(result[0]!.rank).toBe(1);
      expect(result[0]!.wastedSeats).toBe(0);
      expect(result[0]!.reason.code).toBe("exact_fit_clear");

      expect(result[1]!.tableId).toBe("t6");
      expect(result[1]!.rank).toBe(2);
      expect(result[1]!.wastedSeats).toBe(2);
      expect(result[1]!.reason.code).toBe("best_fit_clear");
    });

    it("ranks an exact fit above a table squeezed past its capacity", () => {
      const tables = [
        makeTable({ id: "t4", capacity: 4, maxCovers: 6 }),
        makeTable({ id: "t6", capacity: 6 }),
      ];

      const result = suggestTables({ tables, partySize: 6, at: AT });

      expect(result.map((r) => r.tableId)).toEqual(["t6", "t4"]);
      expect(result[1]!.wastedSeats).toBe(-2);
      expect(result[1]!.reason.code).toBe("over_capacity");
    });

    it("prefers a spare seat over a squeeze of the same size", () => {
      const tables = [
        makeTable({ id: "a3", capacity: 3, maxCovers: 4 }),
        makeTable({ id: "b5", capacity: 5 }),
      ];

      const result = suggestTables({ tables, partySize: 4, at: AT });

      expect(result.map((r) => r.tableId)).toEqual(["b5", "a3"]);
    });

    it("never suggests tables that are too small, violate min/maxCovers, inactive, blocked, or non-available", () => {
      const tables = [
        makeTable({ id: "too-small", capacity: 2 }),
        makeTable({ id: "min-high", capacity: 6, minCovers: 5 }),
        makeTable({ id: "max-low", capacity: 6, maxCovers: 3 }),
        makeTable({ id: "inactive", capacity: 4, isActive: false }),
        makeTable({ id: "blocked", capacity: 4 }),
        makeTable({ id: "occupied", capacity: 4, status: "OCCUPIED" }),
        makeTable({ id: "dirty", capacity: 4, status: "DIRTY" }),
        makeTable({ id: "ready", capacity: 4, status: "READY" }),
        makeTable({ id: "good", capacity: 4, status: "AVAILABLE" }),
      ];

      const result = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        blockedTableIds: new Set(["blocked"]),
      });

      expect(result.map((s) => s.tableId)).toEqual(["good"]);
    });

    it("ignores live table status when requireAvailableStatus is false (future reservations)", () => {
      const tables = [
        makeTable({ id: "t4", capacity: 4, status: "OCCUPIED" }),
        makeTable({ id: "t6", capacity: 6, status: "AVAILABLE" }),
      ];

      const result = suggestTables({
        tables,
        partySize: 4,
        at: minutesAfter(180),
        requireAvailableStatus: false,
      });

      expect(result.map((s) => s.tableId)).toEqual(["t4", "t6"]);
    });

    it("returns an empty array when no table fits or partySize is invalid", () => {
      const tables = [makeTable({ id: "t2", capacity: 2 })];
      expect(suggestTables({ tables, partySize: 4, at: AT })).toEqual([]);
      expect(suggestTables({ tables, partySize: 0, at: AT })).toEqual([]);
      expect(suggestTables({ tables: [], partySize: 2, at: AT })).toEqual([]);
    });
  });

  describe("fit with next bookings", () => {
    it("excludes tables with overlapping active bookings and ignores cancelled/no-show/completed bookings", () => {
      const tables = [
        makeTable({ id: "t1", capacity: 4 }),
        makeTable({ id: "t2", capacity: 4 }),
        makeTable({ id: "t3", capacity: 4 }),
      ];
      const bookings = [
        // Overlaps [0, 90)
        makeBooking({ id: "b1", tableId: "t1", startMin: 30, endMin: 120, status: "CONFIRMED" }),
        // Cancelled overlap should NOT block t2
        makeBooking({ id: "b2", tableId: "t2", startMin: 15, endMin: 105, status: "CANCELLED" }),
        // No-show overlap should NOT block t3
        makeBooking({ id: "b3", tableId: "t3", startMin: 0, endMin: 90, status: "NO_SHOW" }),
      ];

      const result = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        durationMinutes: 90,
        bookings,
      });

      expect(result.map((s) => s.tableId)).toEqual(["t2", "t3"]);
    });

    it("prefers tables with a comfortable turn-time buffer over a tight squeeze before the next booking", () => {
      const tables = [
        makeTable({ id: "squeezed", capacity: 4 }),
        makeTable({ id: "comfortable", capacity: 4 }),
        makeTable({ id: "wide-open", capacity: 4 }),
      ];
      // Seating window is [0, 90), default turnBufferMinutes = 15
      const bookings = [
        // Next booking at +95 -> 5 min buffer (tight turn!)
        makeBooking({ id: "b1", tableId: "squeezed", startMin: 95, endMin: 185 }),
        // Next booking at +110 -> 20 min buffer (comfortable)
        makeBooking({ id: "b2", tableId: "comfortable", startMin: 110, endMin: 200 }),
      ];

      const result = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        durationMinutes: 90,
        turnBufferMinutes: 15,
        bookings,
        limit: 3,
      });

      expect(result.map((s) => s.tableId)).toEqual(["wide-open", "comfortable", "squeezed"]);
      expect(result[0]!.tightTurn).toBe(false);
      expect(result[0]!.nextBookingBufferMinutes).toBeNull();

      expect(result[1]!.tightTurn).toBe(false);
      expect(result[1]!.nextBookingBufferMinutes).toBe(20);
      expect(result[1]!.freeUntilNextMinutes).toBe(110);
      expect(result[1]!.reason.code).toBe("exact_fit_before_next");

      expect(result[2]!.tightTurn).toBe(true);
      expect(result[2]!.nextBookingBufferMinutes).toBe(5);
      expect(result[2]!.reason.code).toBe("tight_turn");
    });

    it("prefers a slightly larger open table over an exact-fit table with a tight squeeze", () => {
      const tables = [
        makeTable({ id: "t4-squeezed", capacity: 4 }),
        makeTable({ id: "t6-open", capacity: 6 }),
      ];
      const bookings = [
        makeBooking({ id: "b1", tableId: "t4-squeezed", startMin: 95, endMin: 185 }),
      ];

      const result = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        durationMinutes: 90,
        turnBufferMinutes: 15,
        bookings,
      });

      expect(result[0]!.tableId).toBe("t6-open");
      expect(result[1]!.tableId).toBe("t4-squeezed");
      expect(result[1]!.tightTurn).toBe(true);
    });
  });

  describe("section balance", () => {
    it("prefers a quieter section when capacity and booking fit are equal", () => {
      const tables = [
        // Section A already has 2 seated tables
        makeTable({ id: "a-busy-1", capacity: 4, sectionId: "sec-a", status: "OCCUPIED" }),
        makeTable({ id: "a-busy-2", capacity: 4, sectionId: "sec-a", status: "OCCUPIED" }),
        makeTable({ id: "a-open", capacity: 4, sectionId: "sec-a", status: "AVAILABLE" }),
        // Section B has 0 seated tables
        makeTable({ id: "b-open", capacity: 4, sectionId: "sec-b", status: "AVAILABLE" }),
      ];

      const result = suggestTables({ tables, partySize: 4, at: AT });

      expect(result.map((s) => s.tableId)).toEqual(["b-open", "a-open"]);
      expect(result[0]!.reason.code).toBe("exact_fit_quiet_section");
      expect(result[0]!.reason.sectionActiveParties).toBe(0);
    });

    it("counts active overlapping bookings toward section load without double-counting occupied tables", () => {
      const tables = [
        makeTable({ id: "a-seated", capacity: 4, sectionId: "sec-a", status: "OCCUPIED" }),
        makeTable({ id: "a-open", capacity: 4, sectionId: "sec-a", status: "AVAILABLE" }),
        makeTable({ id: "b-seated-1", capacity: 2, sectionId: "sec-b", status: "AVAILABLE" }),
        makeTable({ id: "b-seated-2", capacity: 2, sectionId: "sec-b", status: "AVAILABLE" }),
        makeTable({ id: "b-open", capacity: 4, sectionId: "sec-b", status: "AVAILABLE" }),
      ];
      const bookings = [
        // Same table already OCCUPIED in sec-a -> should count as 1 party total in sec-a, not 2
        makeBooking({ id: "ba", tableId: "a-seated", startMin: -30, endMin: 60, partySize: 4 }),
        // Two active bookings in sec-b -> 2 parties in sec-b
        makeBooking({ id: "bb1", tableId: "b-seated-1", startMin: -20, endMin: 70, partySize: 2 }),
        makeBooking({ id: "bb2", tableId: "b-seated-2", startMin: -10, endMin: 80, partySize: 2 }),
      ];

      const result = suggestTables({ tables, partySize: 4, at: AT, bookings });

      expect(result[0]!.tableId).toBe("a-open");
      expect(result[0]!.reason.sectionActiveParties).toBe(1);
    });
  });

  describe("guest preference and usual table", () => {
    it("prioritizes repeat guest usual table and explains why", () => {
      const tables = [makeTable({ id: "t1", capacity: 4 }), makeTable({ id: "t2", capacity: 4 })];

      const result = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        preference: { preferredTableId: "t2" },
      });

      expect(result[0]!.tableId).toBe("t2");
      expect(result[0]!.reason.code).toBe("usual_table");
    });

    it("says a booking's own table is booked, not usual (#14780)", () => {
      const tables = [makeTable({ id: "t1", capacity: 4 }), makeTable({ id: "t2", capacity: 4 })];
      const suggest = (preference: SuggestGuestPreference) =>
        suggestTables({ tables, partySize: 4, at: AT, preference })[0]!;

      const booked = suggest({ bookedTableId: "t2" });
      expect(booked.tableId).toBe("t2");
      expect(booked.reason.code).toBe("booked_table");
      expect(booked.score).toBe(suggest({ preferredTableId: "t2" }).score);
      const both = suggest({ bookedTableId: "t2", preferredTableId: "t2" });
      expect(both.reason.code).toBe("booked_table");
      expect(both.score).toBe(booked.score);
    });

    it("matches seatingPreference feature tags and preferredSectionId", () => {
      const tables = [
        makeTable({ id: "t1", capacity: 4, sectionId: "sec-main", features: [] }),
        makeTable({ id: "t2", capacity: 4, sectionId: "sec-patio", features: ["patio"] }),
        makeTable({ id: "t3", capacity: 4, sectionId: "sec-main", features: ["window"] }),
      ];

      const withFeature = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        preference: { seatingPreference: "window" },
      });
      expect(withFeature[0]!.tableId).toBe("t3");
      expect(withFeature[0]!.reason.code).toBe("matches_preference");
      expect(withFeature[0]!.reason.matchedPreference).toBe("window");

      const withSection = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        preference: { preferredSectionId: "sec-patio" },
      });
      expect(withSection[0]!.tableId).toBe("t2");
      expect(withSection[0]!.reason.code).toBe("preferred_section");
    });

    it("never suggests an occupied or undersized usual table", () => {
      const tables = [
        makeTable({ id: "usual-occupied", capacity: 4, status: "OCCUPIED" }),
        makeTable({ id: "usual-small", capacity: 2, status: "AVAILABLE" }),
        makeTable({ id: "fallback", capacity: 4, status: "AVAILABLE" }),
      ];

      expect(
        suggestTables({
          tables,
          partySize: 4,
          at: AT,
          preference: { preferredTableId: "usual-occupied" },
        }).map((s) => s.tableId)
      ).toEqual(["fallback"]);

      expect(
        suggestTables({
          tables,
          partySize: 4,
          at: AT,
          preference: { preferredTableId: "usual-small" },
        }).map((s) => s.tableId)
      ).toEqual(["fallback"]);
    });
  });

  describe("deterministic tie-breaking", () => {
    it("breaks ties by priority descending, then label/id ascending regardless of input order", () => {
      const tables = [
        makeTable({ id: "t-b", tableNumber: "T2", capacity: 4, priority: 1 }),
        makeTable({ id: "t-c", tableNumber: "T3", capacity: 4, priority: 5 }),
        makeTable({ id: "t-a", tableNumber: "T1", capacity: 4, priority: 1 }),
      ];

      const forward = suggestTables({ tables, partySize: 4, at: AT, limit: 3 });
      const reversed = suggestTables({
        tables: [...tables].reverse(),
        partySize: 4,
        at: AT,
        limit: 3,
      });

      expect(forward.map((s) => s.tableId)).toEqual(["t-c", "t-a", "t-b"]);
      expect(reversed.map((s) => s.tableId)).toEqual(["t-c", "t-a", "t-b"]);
    });
  });

  describe("tie-breaking by table number", () => {
    it("orders equal tables the way staff count them: T2 before T10", () => {
      const tables = ["t10", "t2", "t1"].map((id) => makeTable({ id }));

      const suggestions = suggestTables({ tables, partySize: 4, at: AT, limit: 3 });

      expect(suggestions.map((s) => s.tableId)).toEqual(["t1", "t2", "t10"]);
    });
  });

  describe("combination occupancy and preservation", () => {
    it("excludes secondary member tables occupied by a TableCombination booking", () => {
      const tables = [
        makeTable({ id: "t1", capacity: 4 }),
        makeTable({ id: "t2", capacity: 4 }),
        makeTable({ id: "t3", capacity: 4 }),
      ];
      const bookings = [
        {
          id: "combo-res",
          tableId: "t1",
          occupiedTableIds: ["t1", "t2"],
          startTime: AT,
          endTime: new Date(AT.getTime() + 90 * 60_000),
          partySize: 8,
          status: "CONFIRMED" as const,
        },
      ];
      const suggestions = suggestTables({ tables, partySize: 4, at: AT, bookings, limit: 3 });
      expect(suggestions.map((s) => s.tableId)).toEqual(["t3"]);
    });

    it("softly prefers standalone tables over active TableCombination members on a tie", () => {
      const tables = [
        makeTable({ id: "t-combo", tableNumber: "T1", capacity: 4, priority: 1 }),
        makeTable({ id: "t-solo", tableNumber: "T2", capacity: 4, priority: 1 }),
      ];
      const suggestions = suggestTables({
        tables,
        partySize: 4,
        at: AT,
        combinationMemberTableIds: new Set(["t-combo"]),
      });
      expect(suggestions.map((s) => s.tableId)).toEqual(["t-solo", "t-combo"]);
    });
  });
});

describe("inferGuestUsualTableId", () => {
  it("returns the table of the most finished visits, ignoring cancelled bookings and no-shows", () => {
    expect(inferGuestUsualTableId([])).toBeNull();
    expect(
      inferGuestUsualTableId([
        { tableId: "t1", status: "CANCELLED" },
        { tableId: "t1", status: "NO_SHOW" },
      ])
    ).toBeNull();
    expect(
      inferGuestUsualTableId([
        { tableId: "t2", status: "COMPLETED" },
        { tableId: "t1", status: "COMPLETED" },
        { tableId: "t2", status: "COMPLETED" },
        { tableId: "t1", status: "CANCELLED" },
      ])
    ).toBe("t2");
  });

  it("does not count a booking the guest has not sat down for yet", () => {
    expect(inferGuestUsualTableId([{ tableId: "t1", status: "CONFIRMED" }])).toBeNull();
    expect(
      inferGuestUsualTableId([
        { tableId: "t1", status: "COMPLETED" },
        { tableId: "t1", status: "COMPLETED" },
        { tableId: "t2", status: "CONFIRMED" },
        { tableId: "t2", status: "CONFIRMED" },
        { tableId: "t2", status: "PENDING" },
      ])
    ).toBe("t1");
  });

  it("calls no table usual until the guest has finished two visits there (#14780)", () => {
    expect(inferGuestUsualTableId([{ tableId: "t1", status: "COMPLETED" }])).toBeNull();
    expect(
      inferGuestUsualTableId([
        { tableId: "t3", status: "COMPLETED" },
        { tableId: "t1", status: "COMPLETED" },
        { tableId: "t2", status: "COMPLETED" },
      ])
    ).toBeNull();
  });
});
