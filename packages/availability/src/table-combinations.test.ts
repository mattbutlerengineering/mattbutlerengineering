import { describe, it, expect } from "vitest";
import {
  filterSuitableCombinations,
  freeCombinations,
  freeCombinationsV2,
  listSlots,
  runPipeline,
  traceDay,
  type BookingSnapshot,
  type EngineTable,
  type EngineTableCombination,
} from "./index.js";

const DAY = "2026-06-15"; // Monday
const NOW = new Date("2026-06-15T12:00:00.000Z");

const BASE_TABLES: EngineTable[] = [
  { id: "t1", name: "T1", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 0 },
  { id: "t2", name: "T2", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 1 },
  { id: "t3", name: "T3", capacity: 2, minCovers: 1, maxCovers: 2, isActive: true, priority: 2 },
];

const COMBO_8: EngineTableCombination = {
  id: "comb-1",
  name: "T1 + T2",
  tableIds: ["t1", "t2"],
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
};

function makeSnapshot(overrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return {
    timezone: "UTC",
    config: {
      venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
      schedules: [{ id: "sched-1", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [
        {
          id: "ss-1",
          scheduleId: "sched-1",
          venueServiceId: "svc-dinner",
          opensAt: 18 * 60,
          lastSeatingAt: 20 * 60,
          closesAt: 22 * 60,
          seating: { version: 1, interval: 60 },
          bookingTypes: ["online", "phone"],
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          dayHours: { version: 1, sets: [] },
        },
      ],
      assignments: [
        { id: "sa-1", scheduleId: "sched-1", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [],
    },
    tables: BASE_TABLES,
    reservations: [],
    holds: [],
    settings: { maxPartySize: 12 },
    ...overrides,
  };
}

describe("Table combinations in availability engine (#10483)", () => {
  it("seats an 8-top via two joined 4-tops when no single table fits", () => {
    const snap = makeSnapshot({ combinations: [COMBO_8] });
    const slots = listSlots(snap, DAY, 8, "online", NOW);
    expect(slots).toHaveLength(3);
    expect(slots[0]?.available).toBe(true);
    expect(slots[0]?.tables).toEqual([]);
    expect(slots[0]?.bestCombination?.combinationId).toBe("comb-1");
    expect(slots[0]?.bestCombination?.tableIds).toEqual(["t1", "t2"]);

    const start = new Date(`${DAY}T18:00:00.000Z`);
    const pipe = runPipeline(snap, { start, partySize: 8, channel: "online" }, NOW);
    expect(pipe.outcome).toBe("available");
  });

  it("refuses an 8-top with no_table when no combination exists", () => {
    const snap = makeSnapshot();
    const slots = listSlots(snap, DAY, 8, "online", NOW);
    expect(slots[0]?.available).toBe(false);
    expect(slots[0]?.reason).toBe("no_table");

    const start = new Date(`${DAY}T18:00:00.000Z`);
    const pipe = runPipeline(snap, { start, partySize: 8, channel: "online" }, NOW);
    expect(pipe.outcome).toBe("unavailable");
    expect(pipe.code).toBe("no_table");
  });

  it("prefers a free single table over a combination when both fit", () => {
    const snap = makeSnapshot({
      tables: [
        ...BASE_TABLES,
        {
          id: "t8",
          name: "T8",
          capacity: 8,
          minCovers: 4,
          maxCovers: 8,
          isActive: true,
          priority: 3,
        },
      ],
      combinations: [COMBO_8],
    });
    const slots = listSlots(snap, DAY, 8, "online", NOW);
    expect(slots[0]?.available).toBe(true);
    expect(slots[0]?.tables.map((t) => t.id)).toEqual(["t8"]);
    expect(slots[0]?.bestCombination).toBeUndefined();
  });

  it("blocks the combination when either constituent table is booked, held, blocked, or inactive", () => {
    const start = new Date(`${DAY}T18:00:00.000Z`);
    const end = new Date(`${DAY}T20:00:00.000Z`);

    const bookedSnap = makeSnapshot({
      combinations: [COMBO_8],
      reservations: [{ id: "r1", tableId: "t2", startTime: start, endTime: end, partySize: 2 }],
    });
    expect(listSlots(bookedSnap, DAY, 8, "online", NOW)[0]?.available).toBe(false);

    const heldSnap = makeSnapshot({
      combinations: [COMBO_8],
      holds: [
        {
          id: "h1",
          tableId: "t1",
          startTime: start,
          endTime: end,
          partySize: 4,
          expiresAt: new Date(NOW.getTime() + 600_000),
        },
      ],
    });
    expect(listSlots(heldSnap, DAY, 8, "online", NOW)[0]?.available).toBe(false);

    const blockedSnap = makeSnapshot({
      combinations: [COMBO_8],
      config: {
        ...makeSnapshot().config,
        dateRules: [
          {
            id: "rule-block",
            kind: "closure",
            targetKind: "tables",
            tableIds: ["t2"],
            startsOn: DAY,
            endsOn: DAY,
          },
        ],
      },
    });
    expect(listSlots(blockedSnap, DAY, 8, "online", NOW)[0]?.available).toBe(false);
    const blockedPipe = runPipeline(
      blockedSnap,
      { start, partySize: 8, channel: "online", combinationId: "comb-1" },
      NOW
    );
    expect(blockedPipe).toMatchObject({ outcome: "unavailable", code: "no_table", stoppedAt: 8 });
    expect(blockedPipe.steps[7]?.facts).toMatchObject({ tableIssue: "table_blocked" });

    const inactiveSnap = makeSnapshot({
      tables: BASE_TABLES.map((t) => (t.id === "t2" ? { ...t, isActive: false } : t)),
      combinations: [COMBO_8],
    });
    expect(filterSuitableCombinations([COMBO_8], inactiveSnap.tables, 8)).toEqual([]);
    expect(listSlots(inactiveSnap, DAY, 8, "online", NOW)[0]?.available).toBe(false);
  });

  it("blocks single-table bookings on every constituent table occupied by a combined booking", () => {
    const start = new Date(`${DAY}T18:00:00.000Z`);
    const end = new Date(`${DAY}T20:00:00.000Z`);
    const snap = makeSnapshot({
      combinations: [COMBO_8],
      reservations: [
        {
          id: "r-combo",
          tableId: "t1",
          occupiedTableIds: ["t1", "t2"],
          startTime: start,
          endTime: end,
          partySize: 8,
        },
      ],
    });
    const t1Pipe = runPipeline(
      snap,
      { start, partySize: 4, channel: "online", tableId: "t1" },
      NOW
    );
    expect(t1Pipe).toMatchObject({ outcome: "unavailable", code: "no_table" });
    expect(t1Pipe.steps[7]?.facts).toMatchObject({ tableIssue: "conflict" });
    const t2Pipe = runPipeline(
      snap,
      { start, partySize: 4, channel: "online", tableId: "t2" },
      NOW
    );
    expect(t2Pipe).toMatchObject({ outcome: "unavailable", code: "no_table" });
    expect(t2Pipe.steps[7]?.facts).toMatchObject({ tableIssue: "conflict" });
    expect(listSlots(snap, DAY, 4, "online", NOW)[0]?.available).toBe(false);
  });

  it("selects the tightest-fitting combination deterministically", () => {
    const snap = makeSnapshot({
      tables: [
        ...BASE_TABLES,
        {
          id: "t4",
          name: "T4",
          capacity: 6,
          minCovers: 4,
          maxCovers: 6,
          isActive: true,
          priority: 3,
        },
      ],
      combinations: [
        {
          id: "comb-big",
          name: "Big",
          tableIds: ["t1", "t4"],
          minSeats: 6,
          maxSeats: 10,
          isActive: true,
        },
        COMBO_8,
      ],
    });
    const matches = freeCombinations(
      snap,
      {
        serviceDate: DAY,
        scheduleId: "sched-1",
        services: [],
        bookingOpen: { online: true, phone: true, waitlist: true },
        closures: [],
      },
      18 * 60,
      7,
      new Date(`${DAY}T18:00:00.000Z`),
      NOW
    );
    expect(matches.map((m) => m.combinationId)).toEqual(["comb-1", "comb-big"]);
  });

  it("agrees across runPipeline, listSlots, and traceDay for combinations", () => {
    const snap = makeSnapshot({ combinations: [COMBO_8] });
    const start = new Date(`${DAY}T18:00:00.000Z`);

    expect(runPipeline(snap, { start, partySize: 8, channel: "online" }, NOW).outcome).toBe(
      "available"
    );
    expect(listSlots(snap, DAY, 8, "online", NOW)[0]?.available).toBe(true);
    const traced = traceDay(snap, DAY, { partySize: 8, now: NOW });
    expect(traced.times[0]?.outcome).toBe("bookable");
  });

  it("freeCombinationsV2 respects date-exception rules and turnover buffer", () => {
    const v2Snap = {
      timezone: "UTC",
      config: {
        weeklySchedules: [{ id: "ws-1", name: "Regular", isDefault: true }],
        weeklyScheduleServices: [],
        venueServices: [{ id: "vs-1", name: "Dinner", position: 0 }],
        dateExceptions: [
          {
            id: "ex-1",
            kind: "different_hours" as const,
            startsOn: DAY,
            endsOn: DAY,
            deletedAt: null,
            services: {
              version: 1 as const,
              services: [
                {
                  venueServiceId: "vs-1",
                  opensAt: 17 * 60,
                  lastSeatingAt: 22 * 60,
                  closesAt: 23 * 60,
                  rules: { interval: 30, bufferMinutes: 30 },
                },
              ],
            },
          },
        ],
        availabilityBlocks: [],
        availabilityBlockTables: [],
      },
      tables: BASE_TABLES,
      combinations: [COMBO_8],
      reservations: [
        {
          id: "r1",
          tableId: "t1",
          startTime: new Date(`${DAY}T17:00:00.000Z`),
          endTime: new Date(`${DAY}T17:45:00.000Z`),
          partySize: 4,
          status: "CONFIRMED",
        },
      ],
      holds: [],
      settings: { defaultDurationMinutes: 90, bufferMinutes: 0 },
    };
    const day = {
      serviceDate: DAY,
      scheduleId: "ws-1",
      services: [
        {
          id: "svc-1",
          venueServiceId: "vs-1",
          name: "Dinner",
          opensAt: 17 * 60,
          lastSeatingAt: 22 * 60,
          closesAt: 23 * 60,
          slotInterval: 30,
          bufferMinutes: 30,
          bookingTypes: ["online", "phone"],
        },
      ],
      bookingOpen: { online: true, phone: true, waitlist: true },
      closures: [],
    };
    // 18:00 is only 15m after r1 ended at 17:45, violating the 30m exception buffer.
    const blocked = freeCombinationsV2(
      v2Snap as never,
      day as never,
      18 * 60,
      8,
      new Date(`${DAY}T18:00:00.000Z`),
      NOW
    );
    expect(blocked).toEqual([]);

    // 18:30 is 45m after r1 ended at 17:45, so the combination is free again.
    const open = freeCombinationsV2(
      v2Snap as never,
      day as never,
      18 * 60 + 30,
      8,
      new Date(`${DAY}T18:30:00.000Z`),
      NOW
    );
    expect(open.map((m) => m.combinationId)).toEqual(["comb-1"]);
  });
});
