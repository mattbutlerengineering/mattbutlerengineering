import { describe, it, expect } from "vitest";
import type { AvailabilityConfig, VenueSettings } from "@mbe/types";
import {
  serviceDayInstant,
  type BookingSnapshot,
  type EngineTable,
  type Slot,
} from "@mbe/availability";
import {
  computeWaitlistEligibleTimes,
  evaluateTimeWaitlistEligibility,
  formatMinuteHHMM,
  parseRequestedTimeMinute,
} from "./time-waitlist-eligibility.js";

const TIMEZONE = "UTC";
const NOW = new Date("2026-06-10T12:00:00.000Z");
const SERVICE_DATE = "2026-06-15"; // Monday
const REQUESTED_START = new Date("2026-06-15T19:00:00.000Z");
const REQUESTED_END = new Date("2026-06-15T20:30:00.000Z");
const REQUESTED_MINUTE = 19 * 60;

const TABLE_4: EngineTable = {
  id: "table-4",
  name: "Table 1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  isActive: true,
  priority: 1,
};

function baseConfig(overrides: Partial<AvailabilityConfig> = {}): AvailabilityConfig {
  return {
    venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0, archivedAt: null }],
    weeklySchedules: [{ id: "sched-1", name: "Regular", isDefault: true, archivedAt: null }],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "sched-1",
      venueServiceId: "svc-dinner",
      weekday,
      opensAt: 17 * 60,
      lastSeatingAt: 21 * 60,
      closesAt: 23 * 60,
      seating: { version: 1, interval: 30 },
      bookingTypes: ["online", "phone"],
    })),
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return {
    timezone: TIMEZONE,
    config: baseConfig(),
    tables: [TABLE_4],
    reservations: [],
    holds: [],
    settings: { defaultReservationDuration: 90, maxPartySize: 8 },
    ...overrides,
  };
}

function makeVenueSettings(overrides: Partial<VenueSettings> = {}): VenueSettings {
  return {
    defaultReservationDuration: 90,
    maxPartySize: 8,
    minAdvanceBooking: 1,
    maxAdvanceBooking: 30,
    ...overrides,
  };
}

function fullByReservation(snapshotOverrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return makeSnapshot({
    reservations: [
      {
        id: "res-existing",
        tableId: TABLE_4.id,
        startTime: REQUESTED_START,
        endTime: REQUESTED_END,
        partySize: 2,
      },
    ],
    ...snapshotOverrides,
  });
}

function noTableSlot(overrides: Partial<Slot> = {}): Slot {
  return {
    start: REQUESTED_START,
    serviceDate: SERVICE_DATE,
    minute: REQUESTED_MINUTE,
    venueServiceId: "svc-dinner",
    tables: [],
    available: false,
    reason: "no_table",
    ...overrides,
  };
}

describe("computeWaitlistEligibleTimes", () => {
  it("re-verifies a no_table slot through the pipeline and attaches the service name", () => {
    const result = computeWaitlistEligibleTimes({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot()],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([
      {
        time: "19:00",
        start: REQUESTED_START.toISOString(),
        reason: "no_table",
        service: { id: "svc-dinner", name: "Dinner" },
      },
    ]);
  });

  it("omits the service field when no name is found for the slot's service", () => {
    const result = computeWaitlistEligibleTimes({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot()],
      serviceNames: new Map(),
      now: NOW,
    });

    expect(result).toEqual([
      { time: "19:00", start: REQUESTED_START.toISOString(), reason: "no_table" },
    ]);
  });

  it("skips a slot the pipeline actually finds available (listing and the join gate must agree)", () => {
    const result = computeWaitlistEligibleTimes({
      snapshot: makeSnapshot(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot()],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it("skips slots already marked available without consulting the pipeline", () => {
    const result = computeWaitlistEligibleTimes({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot({ available: true, reason: undefined })],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it("skips a slot refused for a reason other than no_table/pacing without consulting the pipeline", () => {
    const result = computeWaitlistEligibleTimes({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot({ reason: undefined })],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it("skips a past-midnight slot (minute >= 1440) even though its wrapped HH:mm is independently no_table too (ADR-029)", () => {
    // A past-midnight service: open from service-day midnight through 25:00 (minute 1500),
    // on a 30-minute grid. Minute 1470 (00:30 the next calendar day) is a real seating of
    // this service day; its wrapped "00:30" would mis-resolve to the SAME-DAY 00:30
    // instant instead. Both instants are booked out on the venue's only table, so both
    // independently read `eligible: true, code: "no_table"` from
    // evaluateTimeWaitlistEligibility. Without the minute >= 1440 guard this slot would
    // still end up in the result (via the wrapped, wrong instant) -- the only thing
    // keeping it out is the guard itself.
    const pastMidnightConfig = baseConfig({
      weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `wss-${weekday}`,
        weeklyScheduleId: "sched-1",
        venueServiceId: "svc-dinner",
        weekday,
        opensAt: 0,
        lastSeatingAt: 1470,
        closesAt: 1500,
        seating: { version: 1, interval: 30 },
        bookingTypes: ["online", "phone"],
      })),
    });
    const snapshot = makeSnapshot({
      config: pastMidnightConfig,
      reservations: [
        {
          id: "res-wrapped-instant",
          tableId: TABLE_4.id,
          startTime: new Date("2026-06-15T00:30:00.000Z"),
          endTime: new Date("2026-06-15T02:00:00.000Z"),
          partySize: 2,
        },
        {
          id: "res-real-past-midnight-instant",
          tableId: TABLE_4.id,
          startTime: new Date("2026-06-16T00:30:00.000Z"),
          endTime: new Date("2026-06-16T02:00:00.000Z"),
          partySize: 2,
        },
      ],
    });

    const result = computeWaitlistEligibleTimes({
      snapshot,
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot({ minute: 1470, start: new Date("2026-06-16T00:30:00.000Z") })],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it("returns no entries when the waitlist channel is closed by an availability block", () => {
    const config = baseConfig({
      availabilityBlocks: [
        {
          id: "blk-wl-off",
          targetKind: "channel",
          channels: ["waitlist"],
          startsOn: SERVICE_DATE,
          endsOn: SERVICE_DATE,
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      ],
    });

    const result = computeWaitlistEligibleTimes({
      snapshot: fullByReservation({ config }),
      venueSettings: makeVenueSettings(),
      serviceDate: SERVICE_DATE,
      partySize: 2,
      offered: [noTableSlot()],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([]);
  });

  it("closes only while a part-day waitlist pause runs, for the listing and the join (#14447)", () => {
    const snapshot = fullByReservation({
      config: baseConfig({
        availabilityBlocks: [
          {
            id: "blk-wl-evening",
            targetKind: "channel",
            channels: ["waitlist"],
            startsOn: SERVICE_DATE,
            endsOn: SERVICE_DATE,
            repeatWeekdays: [],
            excludedDates: [],
            window: { version: 1, from: 17 * 60, to: 18 * 60 },
            source: "manual",
          },
        ],
      }),
    });
    const at = (minute: number) => {
      const now = serviceDayInstant(SERVICE_DATE, minute, TIMEZONE)!;
      const shared = {
        snapshot,
        venueSettings: makeVenueSettings(),
        serviceDate: SERVICE_DATE,
        partySize: 2,
        now,
      };
      return {
        listed: computeWaitlistEligibleTimes({
          ...shared,
          offered: [noTableSlot()],
          serviceNames: new Map(),
        }).length,
        join: evaluateTimeWaitlistEligibility({ ...shared, requestedTime: "19:00" }),
      };
    };
    expect(at(16 * 60)).toMatchObject({ listed: 1, join: { eligible: true } });
    expect(at(17 * 60 + 30)).toMatchObject({ listed: 0, join: { reason: "waitlist_closed" } });
  });

  it("returns no entries for a party no table at the venue could ever seat", () => {
    const result = computeWaitlistEligibleTimes({
      snapshot: fullByReservation(),
      venueSettings: makeVenueSettings({ maxPartySize: 10 }),
      serviceDate: SERVICE_DATE,
      partySize: 6,
      offered: [noTableSlot()],
      serviceNames: new Map([["svc-dinner", "Dinner"]]),
      now: NOW,
    });

    expect(result).toEqual([]);
  });
});

describe("parseRequestedTimeMinute / formatMinuteHHMM", () => {
  it("round-trips a valid HH:mm", () => {
    expect(parseRequestedTimeMinute("19:00")).toBe(REQUESTED_MINUTE);
    expect(formatMinuteHHMM(REQUESTED_MINUTE)).toBe("19:00");
  });

  it("rejects a malformed time", () => {
    expect(parseRequestedTimeMinute("25:00")).toBeNull();
    expect(parseRequestedTimeMinute("not-a-time")).toBeNull();
  });

  it("normalizes a past-midnight minute back onto the 24h clock", () => {
    expect(formatMinuteHHMM(1440)).toBe("00:00");
    expect(formatMinuteHHMM(1500)).toBe("01:00");
  });
});
