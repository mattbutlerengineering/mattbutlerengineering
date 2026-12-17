import type { BookingSnapshot } from "@mbe/availability";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./availability-snapshot.js", () => ({
  loadAvailabilitySnapshot: vi.fn(),
}));

import { judgeBooking } from "./assert-bookable.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";

const TZ = "America/Los_Angeles";
const at = (hhmm: string) => new Date(`2026-11-06T${hhmm}:00-08:00`);
const NOW = new Date("2026-11-06T12:00:00Z");

const snapshot = (): BookingSnapshot => ({
  timezone: TZ,
  config: {
    schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    scheduleServices: [
      {
        id: "dinner",
        scheduleId: "regular",
        venueServiceId: "vs-dinner",
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1320,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
        weekdays: [],
        dayHours: { version: 1, sets: [] },
        rules: { version: 1, bufferMinutes: 15 },
      },
    ],
    assignments: [
      { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
    ],
    dateRules: [],
  },
  tables: [
    { id: "t-4", name: "4", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 1 },
  ],
  reservations: [
    { id: "r1", tableId: "t-4", startTime: at("18:00"), endTime: at("19:30"), partySize: 4 },
  ],
  holds: [],
  settings: null,
});

const db = {
  venue: { findUnique: vi.fn().mockResolvedValue({ ianaTimezone: TZ }) },
  reservationHold: { findMany: vi.fn().mockResolvedValue([]) },
} as never;

const request = (start: Date, extra: Record<string, unknown> = {}) => ({
  venueId: "venue-1",
  tableId: "t-4",
  start,
  partySize: 4,
  channel: "phone" as const,
  ...extra,
});

describe("judgeBooking with a service buffer", () => {
  beforeEach(() => {
    vi.mocked(loadAvailabilitySnapshot).mockResolvedValue({
      snapshot: snapshot(),
      version: 1,
      warnings: [],
      source: "rows",
      unconfigured: false,
      venueSettings: null,
    });
  });

  it("answers conflict inside the buffer and ok once it has passed", async () => {
    expect(await judgeBooking(db, request(at("19:30")), NOW)).toEqual({ kind: "conflict" });
    expect(await judgeBooking(db, request(at("19:44")), NOW)).toEqual({ kind: "conflict" });
    expect(await judgeBooking(db, request(at("19:45")), NOW)).toEqual({ kind: "ok" });
  });

  it("lets staff keep a booking that already sits inside the buffer when time and table are unchanged", async () => {
    const closeBy = {
      id: "r2",
      tableId: "t-4",
      startTime: at("19:30"),
      endTime: at("21:00"),
      partySize: 4,
    };
    vi.mocked(loadAvailabilitySnapshot).mockResolvedValue({
      snapshot: { ...snapshot(), reservations: [snapshot().reservations[0]!, closeBy] },
      version: 1,
      warnings: [],
      source: "rows",
      unconfigured: false,
      venueSettings: null,
    });
    const edit = request(at("19:30"), { excludeReservationId: "r2", end: at("21:00") });
    // Excluding itself it is plainly inside r1's buffer: refused when moved...
    expect(await judgeBooking(db, edit, NOW)).toEqual({ kind: "conflict" });
    // ...but accepted when the edit changes neither time nor table.
    expect(await judgeBooking(db, { ...edit, ignoreBuffer: true }, NOW)).toEqual({ kind: "ok" });
  });
});
