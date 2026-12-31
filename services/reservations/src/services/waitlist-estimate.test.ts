import { describe, it, expect } from "vitest";
import {
  estimateWaitFromTurnover,
  estimateWaitlistQueue,
  type EstimateTable,
  type EstimateReservation,
} from "./waitlist-estimate.js";

const NOW = new Date("2026-06-01T18:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const table = (id: string, overrides: Partial<EstimateTable> = {}): EstimateTable => ({
  id,
  capacity: 4,
  minCovers: 1,
  maxCovers: null,
  isActive: true,
  ...overrides,
});

const reservation = (
  tableId: string,
  start: number,
  end: number,
  status: EstimateReservation["status"] = "CONFIRMED"
): EstimateReservation => ({ tableId, startTime: at(start), endTime: at(end), status });

// Party of 2 -> default 75 min duration.
const estimates = (
  tables: EstimateTable[],
  reservations: EstimateReservation[],
  positions: number[]
) =>
  positions.map((position) =>
    estimateWaitFromTurnover({ position, partySize: 2, now: NOW, tables, reservations })
  );

describe("estimateWaitFromTurnover", () => {
  it("uses the k-th earliest table free time, cycling by one duration past the table count", () => {
    const tables = [table("t1"), table("t2")];
    const reservations = [reservation("t2", -30, 40)];
    // t1 is free now, t2 frees at +40; each further cycle adds 75 minutes.
    expect(estimates(tables, reservations, [1, 2, 3, 4, 5])).toEqual([0, 40, 75, 115, 150]);
  });

  it("ignores tables the party does not fit and inactive tables", () => {
    const tables = [
      table("small", { capacity: 2, maxCovers: null }),
      table("huge", { capacity: 10, minCovers: 6 }),
      table("off", { isActive: false }),
    ];
    expect(estimates(tables, [], [1, 2])).toEqual([0, 75]);
  });

  it("skips a table blocked by an upcoming reservation starting within the duration", () => {
    const tables = [table("t1"), table("t2")];
    const reservations = [reservation("t2", 30, 105)];
    expect(estimates(tables, reservations, [1, 2])).toEqual([0, 75]);
  });

  it("does not count cancelled or finished reservations", () => {
    const tables = [table("t1")];
    const reservations = [reservation("t1", -30, 40, "CANCELLED"), reservation("t1", -90, -5)];
    expect(estimates(tables, reservations, [1])).toEqual([0]);
  });

  it("returns null when no table fits the party", () => {
    expect(estimates([table("t1", { capacity: 1 })], [], [1])).toEqual([null]);
  });

  it("counts PENDING bookings (the staff default) as occupying a table", () => {
    const tables = [table("t1")];
    const reservations = [reservation("t1", -30, 90, "PENDING")];
    expect(estimates(tables, reservations, [1])).toEqual([90]);
  });

  it("counts an upcoming PENDING booking as a block", () => {
    const tables = [table("t1"), table("t2")];
    const reservations = [reservation("t2", 30, 105, "PENDING")];
    expect(estimates(tables, reservations, [1, 2])).toEqual([0, 75]);
  });

  describe("free window measured from freeAt", () => {
    it("blocks a table occupied until +120 with a booking at +135 (only a 15 min gap)", () => {
      // Party of 2 -> 75 min duration; window is [120, 195) and 135 is inside it.
      const tables = [table("t1")];
      const reservations = [reservation("t1", -30, 120), reservation("t1", 135, 210)];
      expect(estimates(tables, reservations, [1])).toEqual([null]);
    });

    it("blocks when a booking starts exactly at freeAt", () => {
      const tables = [table("t1")];
      const reservations = [reservation("t1", -30, 120), reservation("t1", 120, 195)];
      expect(estimates(tables, reservations, [1])).toEqual([null]);
    });

    it("does not block when the next booking starts exactly freeAt + duration", () => {
      const tables = [table("t1")];
      const reservations = [reservation("t1", -30, 120), reservation("t1", 195, 270)];
      expect(estimates(tables, reservations, [1])).toEqual([120]);
    });
  });

  it("returns null for non-positive or non-integer queue positions", () => {
    const tables = [table("t1")];
    expect(estimates(tables, [], [0, -2, Number.NaN])).toEqual([null, null, null]);
  });

  it("uses the latest endTime when multiple active reservations overlap on the same table", () => {
    const tables = [table("t1")];
    const reservations = [reservation("t1", -30, 20), reservation("t1", -10, 60)];
    expect(estimates(tables, reservations, [1])).toEqual([60]);
  });

  it("treats secondary member tables of a combination booking as occupied", () => {
    const tables = [table("t1"), table("t2")];
    const reservations: EstimateReservation[] = [
      {
        tableId: "t1",
        occupiedTableIds: ["t1", "t2"],
        startTime: at(-15),
        endTime: at(45),
        status: "CONFIRMED",
      },
    ];
    expect(estimates(tables, reservations, [1, 2])).toEqual([45, 45]);
  });

  it("applies DIRTY and unlinked OCCUPIED survival floors when table status is supplied", () => {
    expect(
      estimateWaitFromTurnover({
        position: 1,
        partySize: 2,
        now: NOW,
        tables: [table("t1", { status: "DIRTY" })],
        reservations: [],
      })
    ).toBe(10);
    expect(
      estimateWaitFromTurnover({
        position: 1,
        partySize: 2,
        now: NOW,
        tables: [table("t1", { status: "OCCUPIED" })],
        reservations: [],
      })
    ).toBe(38);
  });
});

describe("estimateWaitlistQueue (multi-class DES)", () => {
  it("keeps incompatible party sizes independent so a 2-top does not inflate a 6-top wait", () => {
    const tables = [
      table("t2-a", { capacity: 2, minCovers: 1, maxCovers: 2 }),
      table("t6-a", { capacity: 6, minCovers: 4, maxCovers: 6 }),
    ];
    const quotes = estimateWaitlistQueue({
      now: NOW,
      tables,
      reservations: [],
      queue: [
        { id: "p2-1", partySize: 2 },
        { id: "p2-2", partySize: 2 },
        { id: "p6-1", partySize: 6 },
      ],
    });
    expect(quotes.get("p2-1")).toBe(0);
    expect(quotes.get("p2-2")).toBe(75);
    expect(quotes.get("p6-1")).toBe(0);
  });

  it.each([
    ["100 minutes, so they can sit for 90 first", 100, 0],
    ["80 minutes, too soon for anyone", 80, 160],
  ])("seats a long-staying party before a booking in %s (#14819)", (_name, start, wait) => {
    const quotes = estimateWaitlistQueue({
      now: NOW,
      tables: [table("t1")],
      reservations: [
        { tableId: "t1", startTime: at(start), endTime: at(160), status: "CONFIRMED" },
      ],
      queue: [
        { id: "first", partySize: 2 },
        { id: "second", partySize: 2 },
      ],
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 150 }],
    });
    expect(quotes.get("first")).toBe(wait);
    // Whoever comes next waits for the booked party to leave as well.
    expect(quotes.get("second")).toBe(wait === 0 ? 160 : 310);
  });

  describe("joined tables (#15075)", () => {
    const combinations = [{ tableIds: ["t1", "t2"], minSeats: 5, maxSeats: 8 }];
    const quote = (
      reservations: EstimateReservation[],
      queue: { id: string; partySize: number }[],
      more: Partial<Parameters<typeof estimateWaitlistQueue>[0]> = {}
    ) =>
      Object.fromEntries(
        estimateWaitlistQueue({
          now: NOW,
          tables: [table("t1"), table("t2")],
          reservations,
          combinations,
          queue,
          ...more,
        })
      );

    it("waits for the last of the tables to free", () => {
      expect(
        quote(
          [reservation("t1", -30, 20), reservation("t2", -30, 45)],
          [{ id: "eight", partySize: 8 }]
        )
      ).toEqual({ eight: 45 });
    });

    it("looks for a gap long enough on every table at once", () => {
      // t1 is free until 60, t2 is taken from 0 to 30: no 90 minutes on both before t1's booking ends.
      expect(
        quote(
          [reservation("t1", 60, 120), reservation("t2", 0, 30)],
          [{ id: "eight", partySize: 8 }]
        )
      ).toEqual({ eight: 120 });
    });

    it("keeps both tables from the parties behind", () => {
      const quotes = quote(
        [],
        [
          { id: "eight", partySize: 8 },
          { id: "two", partySize: 2 },
        ]
      );
      expect(quotes.eight).toBe(0);
      expect(quotes.two).toBeGreaterThan(0);
    });

    it("lets a small party use a table until the join it belongs to starts", () => {
      expect(
        quote(
          [reservation("t2", 30, 200)],
          [
            { id: "eight", partySize: 8 },
            { id: "two", partySize: 2 },
          ]
        )
      ).toEqual({ eight: 200, two: 0 });
    });

    it("seats a party at one table that fits before joining two", () => {
      const quotes = quote(
        [],
        [
          { id: "six", partySize: 6 },
          { id: "two", partySize: 2 },
        ],
        { tables: [table("t1"), table("t2"), table("t6", { capacity: 6, minCovers: 5 })] }
      );
      expect(quotes).toEqual({ six: 0, two: 0 });
    });

    it.each([
      ["a paused table", { blockedTableIds: new Set(["t2"]) }],
      ["a table no longer in use", { tables: [table("t1"), table("t2", { isActive: false })] }],
    ])("offers no join with %s", (_name, more) => {
      expect(quote([], [{ id: "eight", partySize: 8 }], more)).toEqual({ eight: null });
    });
  });

  it("jumps past future blocking reservations and respects unexpired holds & combination occupancy", () => {
    const tables = [table("t1"), table("t2")];
    const reservations: EstimateReservation[] = [
      {
        tableId: "t1",
        occupiedTableIds: ["t1", "t2"],
        startTime: at(20),
        endTime: at(100),
        status: "CONFIRMED",
      },
    ];
    const quotes = estimateWaitlistQueue({
      now: NOW,
      tables,
      reservations,
      queue: [{ id: "p2-1", partySize: 2 }],
    });
    // Party of 2 needs 75 min, so [0, 75) hits [20, 100) on both t1 and t2 -> jumps to +100.
    expect(quotes.get("p2-1")).toBe(100);
  });

  it("returns null for parties no active unblocked table can seat", () => {
    const quotes = estimateWaitlistQueue({
      now: NOW,
      tables: [table("t1", { capacity: 2 })],
      reservations: [],
      queue: [{ id: "p8", partySize: 8 }],
    });
    expect(quotes.get("p8")).toBeNull();
  });
});
