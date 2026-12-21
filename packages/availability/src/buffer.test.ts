import type { AvailabilityConfig } from "@mbe/types";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { listSlots } from "./pipeline/list-slots.js";
import { runPipeline } from "./pipeline/run-pipeline.js";
import type { BookingSnapshot, EngineTable } from "./slots.js";

const TZ = "America/Los_Angeles";
const DATE = "2026-11-06"; // Friday, PST (UTC-8)
const NOW = new Date("2026-11-06T12:00:00Z");

const TABLES: EngineTable[] = [
  { id: "t-4a", name: "4a", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 1 },
  { id: "t-4b", name: "4b", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 2 },
];

const config = (
  buffers: { dinner?: number; late?: number } = {},
  rulesFor = (n: number | undefined) =>
    n === undefined ? undefined : { version: 1 as const, bufferMinutes: n }
): AvailabilityConfig => ({
  schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [
    { id: "vs-dinner", name: "Dinner", position: 0 },
    { id: "vs-late", name: "Late", position: 1 },
  ],
  scheduleServices: [
    {
      id: "dinner",
      scheduleId: "regular",
      venueServiceId: "vs-dinner",
      opensAt: 1020, // 17:00
      lastSeatingAt: 1260, // 21:00
      closesAt: 1320, // 22:00
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
      weekdays: [],
      dayHours: { version: 1, sets: [] },
      ...(rulesFor(buffers.dinner) ? { rules: rulesFor(buffers.dinner) } : {}),
    },
    {
      id: "late",
      scheduleId: "regular",
      venueServiceId: "vs-late",
      opensAt: 1380, // 23:00
      lastSeatingAt: 1470, // 00:30 next day
      closesAt: 1560, // 02:00 next day
      seating: { version: 1, interval: 15 },
      bookingTypes: ["phone"],
      weekdays: [],
      dayHours: { version: 1, sets: [] },
      ...(rulesFor(buffers.late) ? { rules: rulesFor(buffers.late) } : {}),
    },
  ],
  assignments: [
    { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
  ],
  dateRules: [],
});

const at = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00-08:00`);

const snap = (
  buffers: { dinner?: number; late?: number },
  extra: Partial<BookingSnapshot> = {}
): BookingSnapshot => ({
  timezone: TZ,
  config: config(buffers),
  tables: TABLES.slice(0, 1),
  reservations: [],
  holds: [],
  settings: null,
  ...extra,
});

const booked = {
  id: "r1",
  tableId: "t-4a",
  startTime: at("18:00"),
  endTime: at("19:30"),
  partySize: 4,
};

const phone = (start: Date) => ({ start, partySize: 4, channel: "phone" as const });

describe("buffer between seatings", () => {
  it("refuses 19:30 and 19:44 and accepts 19:45 after a 4-top booked 18:00-19:30", () => {
    const s = snap({ dinner: 15 }, { reservations: [booked] });
    expect(runPipeline(s, phone(at("19:30")), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "no_table",
    });
    expect(runPipeline(s, phone(at("19:44")), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "no_table",
    });
    expect(runPipeline(s, phone(at("19:45")), NOW).outcome).toBe("available");
  });

  it("refuses a new booking whose turn ends inside the buffer before an existing one", () => {
    // New 4-top 16:30-18:00 would not fit; use 17:00 (ends 18:30) vs existing 19:45.
    const later = { ...booked, startTime: at("19:45"), endTime: at("21:15") };
    const s = snap({ dinner: 15 }, { reservations: [later] });
    // 17:00 + 90 min = 18:30; gap to 19:45 is 75 min: fine.
    expect(runPipeline(s, phone(at("17:00")), NOW).outcome).toBe("available");
    // 18:15 + 90 = 19:45: touching, gap 0 < 15: refused. 18:30 ends 20:00: overlap.
    expect(runPipeline(s, phone(at("18:15")), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "no_table",
    });
    // 18:00 + 90 = 19:30: gap 15: accepted.
    expect(runPipeline(s, phone(at("18:00")), NOW).outcome).toBe("available");
  });

  it("buffers an active hold like a reservation, but not an expired one", () => {
    const hold = {
      id: "h1",
      tableId: "t-4a",
      startTime: at("18:00"),
      endTime: at("19:30"),
      partySize: 4,
      expiresAt: new Date(NOW.getTime() + 60_000),
    };
    const active = snap({ dinner: 15 }, { holds: [hold] });
    expect(runPipeline(active, phone(at("19:30")), NOW).outcome).toBe("unavailable");
    expect(runPipeline(active, phone(at("19:45")), NOW).outcome).toBe("available");
    const expired = snap(
      { dinner: 15 },
      { holds: [{ ...hold, expiresAt: new Date(NOW.getTime() - 1) }] }
    );
    expect(runPipeline(expired, phone(at("19:30")), NOW).outcome).toBe("available");
  });

  it("lists the slot as no_table inside the buffer and free after it", () => {
    const s = snap({ dinner: 15 }, { reservations: [booked] });
    const slots = listSlots(s, DATE, 4, "online", NOW);
    const find = (hhmm: string) => slots.find((x) => x.start.getTime() === at(hhmm).getTime());
    expect(find("19:30")).toMatchObject({ available: false, reason: "no_table" });
    expect(find("19:45")).toMatchObject({ available: true });
  });

  it("uses the earlier booking's service buffer, derived from its start time", () => {
    // Existing booking sits in dinner (buffer 30); the new one is in dinner too but dinner is 30.
    const s = snap({ dinner: 30 }, { reservations: [booked] });
    expect(runPipeline(s, phone(at("19:45")), NOW).outcome).toBe("unavailable");
    expect(runPipeline(s, phone(at("20:00")), NOW).outcome).toBe("available");
  });

  it("uses the new booking's buffer when it is the earlier one", () => {
    // Existing in late (buffer 0), new booking before it in dinner (buffer 30)
    // is not relevant: dinner ends 22:00. Use an existing dinner booking at 20:30
    // with buffer 0 on its service, and the new one earlier in the same service.
    const later = { ...booked, startTime: at("20:30"), endTime: at("22:00") };
    const s = snap({ dinner: 30 }, { reservations: [later] });
    // New 18:30 ends 20:00, gap 30: accepted. New 18:45 ends 20:15: gap 15 < 30: refused.
    expect(runPipeline(s, phone(at("18:30")), NOW).outcome).toBe("available");
    expect(runPipeline(s, phone(at("18:45")), NOW).outcome).toBe("unavailable");
  });

  it("treats an earlier booking outside every service as buffer 0", () => {
    const edge = { ...booked, startTime: at("15:30"), endTime: at("17:00") };
    expect(
      runPipeline(snap({ dinner: 60 }, { reservations: [edge] }), phone(at("17:00")), NOW).outcome
    ).toBe("available");
  });

  it("applies across the date boundary for a past-midnight service", () => {
    const lateBooking = {
      ...booked,
      startTime: at("23:00"),
      endTime: at("23:45"),
    };
    const s = snap({ late: 30 }, { reservations: [lateBooking] });
    const nextDay = "2026-11-07";
    // Ends 23:45; the buffer runs to 00:15 on the next calendar date.
    expect(runPipeline(s, phone(at("00:00", nextDay)), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "no_table",
    });
    expect(runPipeline(s, phone(at("00:14", nextDay)), NOW)).toMatchObject({
      outcome: "unavailable",
      code: "no_table",
    });
    expect(runPipeline(s, phone(at("00:15", nextDay)), NOW).outcome).toBe("available");
  });

  it("gives identical results with buffer 0 and with no buffer", () => {
    const withZero = snap({ dinner: 0 }, { reservations: [booked] });
    const without = snap({}, { reservations: [booked] });
    expect(listSlots(withZero, DATE, 4, "online", NOW)).toEqual(
      listSlots(without, DATE, 4, "online", NOW)
    );
  });

  it("property: buffer 0 equals no buffer for any bookings and party", () => {
    const booking = fc.record({
      startMin: fc.integer({ min: 15 * 60, max: 24 * 60 }),
      length: fc.integer({ min: 30, max: 150 }),
      table: fc.constantFrom("t-4a", "t-4b"),
    });
    fc.assert(
      fc.property(
        fc.array(booking, { maxLength: 6 }),
        fc.integer({ min: 1, max: 4 }),
        (bs, party) => {
          const reservations = bs.map((b, i) => ({
            id: `r${i}`,
            tableId: b.table,
            startTime: new Date(at("00:00").getTime() + b.startMin * 60_000),
            endTime: new Date(at("00:00").getTime() + (b.startMin + b.length) * 60_000),
            partySize: 2,
          }));
          const base = { tables: TABLES, reservations };
          const zero = listSlots(snap({ dinner: 0, late: 0 }, base), DATE, party, "phone", NOW);
          const none = listSlots(snap({}, base), DATE, party, "phone", NOW);
          expect(zero).toEqual(none);
        }
      )
    );
  });
});
