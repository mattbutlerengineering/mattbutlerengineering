/**
 * What the guest is told and what they can book must agree (#14564).
 *
 * One table of hours and closures, each a bug that once shipped. For every case the real booking
 * engine and the real "Open now" sign are asked about the same service day. A change to hours or
 * closures belongs here as a new row in `CASES`.
 */
import { describe, expect, it } from "vitest";
import {
  listSlotsV2,
  projectLegacyOperatingHoursV2,
  resolveDaySummaryV2,
  serviceDayInstant,
  type BookingSnapshotV2,
} from "@mbe/availability";
import type { AvailabilityConfigV2, OperatingHours } from "@mbe/types";
import { deriveVenueOpenState, openStateOnDay } from "./venueOpenState.js";

const ZONE = "America/Los_Angeles";
/** A Tuesday, on which the regular week runs lunch 11:00–14:00 and dinner 17:00–23:00. */
const DAY = "2026-12-15";
const MONTH_BEFORE = new Date("2026-11-15T20:00:00Z");
const h = (hours: number, minutes = 0): number => hours * 60 + minutes;

const LUNCH = { venueServiceId: "lunch", opensAt: h(11), lastSeatingAt: h(13), closesAt: h(14) };
const DINNER = { venueServiceId: "dinner", opensAt: h(17), lastSeatingAt: h(21), closesAt: h(23) };
const offered = {
  seating: { version: 1 as const, interval: 30 },
  bookingTypes: ["online" as const, "phone" as const],
};

const week = (scheduleId: string, services: readonly (typeof LUNCH)[]) =>
  [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) =>
    services.map((service) => ({
      id: `${scheduleId}-${weekday}-${service.venueServiceId}`,
      weeklyScheduleId: scheduleId,
      weekday,
      ...service,
      ...offered,
    }))
  );

const config = (overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 => ({
  venueServices: [
    { id: "lunch", name: "Lunch", position: 0 },
    { id: "dinner", name: "Dinner", position: 1 },
  ],
  weeklySchedules: [{ id: "regular", name: "Regular", isDefault: true }],
  weeklyScheduleServices: week("regular", [LUNCH, DINNER]),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
  ...overrides,
});

const onDay = { startsOn: DAY, endsOn: DAY, source: "manual" as const };
const closure = { id: "closure", ...onDay, repeatWeekdays: [], excludedDates: [] };

interface Case {
  readonly name: string;
  readonly config: AvailabilityConfigV2;
  /** Minutes past the service day's midnight; past 1440 is the next calendar day. */
  readonly open: readonly number[];
  readonly closed: readonly number[];
  readonly bookable: readonly number[];
  readonly notBookable: readonly number[];
}

const CASES: readonly Case[] = [
  {
    name: "regular hours",
    config: config(),
    open: [h(11), h(13, 59), h(17), h(22, 59)],
    closed: [h(9), h(10, 59), h(23)],
    bookable: [h(11), h(17), h(21)],
    notBookable: [h(15), h(22)],
  },
  {
    name: "the whole venue closed for the day (#14457, #14518)",
    config: config({ dateExceptions: [{ id: "x", kind: "closed", ...onDay }] }),
    open: [],
    closed: [h(11), h(12), h(17), h(20)],
    bookable: [],
    notBookable: [h(11), h(17), h(20)],
  },
  {
    name: "closing early in the middle of service (#14518, #14527)",
    config: config({
      availabilityBlocks: [
        { ...closure, targetKind: "venue", window: { version: 1, from: h(20), to: h(23) } },
      ],
    }),
    open: [h(11), h(19, 59)],
    closed: [h(20), h(22)],
    bookable: [h(12), h(17)],
    notBookable: [h(20), h(21)],
  },
  {
    name: "a middle service closed all day (#14524, #14537)",
    config: config({
      venueServices: [
        { id: "lunch", name: "Lunch", position: 0 },
        { id: "tea", name: "Tea", position: 1 },
        { id: "dinner", name: "Dinner", position: 2 },
      ],
      weeklyScheduleServices: week("regular", [
        LUNCH,
        { venueServiceId: "tea", opensAt: h(14), lastSeatingAt: h(16), closesAt: h(17) },
        DINNER,
      ]),
      availabilityBlocks: [
        { ...closure, targetKind: "service", venueServiceId: "tea", window: null },
      ],
    }),
    open: [h(13, 59), h(17)],
    closed: [h(14), h(16, 59)],
    bookable: [h(13), h(17)],
    notBookable: [h(14), h(15), h(16)],
  },
  {
    name: "another weekly schedule in force on the date (#14505)",
    config: config({
      weeklySchedules: [
        { id: "regular", name: "Regular", isDefault: true },
        { id: "winter", name: "Winter", isDefault: false },
      ],
      weeklyScheduleServices: [
        ...week("regular", [LUNCH, DINNER]),
        ...week("winter", [
          { venueServiceId: "dinner", opensAt: h(18), lastSeatingAt: h(20), closesAt: h(22) },
        ]),
      ],
      dateExceptions: [{ id: "x", kind: "use_schedule", scheduleId: "winter", ...onDay }],
    }),
    open: [h(18), h(21, 59)],
    closed: [h(12), h(17), h(22)],
    bookable: [h(18), h(20)],
    notBookable: [h(11), h(17), h(21)],
  },
  {
    name: "a service that runs past midnight (#14469)",
    config: config({
      weeklyScheduleServices: week("regular", [
        { venueServiceId: "dinner", opensAt: h(17), lastSeatingAt: h(24, 30), closesAt: h(26) },
      ]),
    }),
    open: [h(17), h(23, 59), h(24), h(25, 59)],
    closed: [h(16), h(26)],
    bookable: [h(23), h(24), h(24, 30)],
    notBookable: [h(16), h(25)],
  },
];

const snapshotOf = (c: AvailabilityConfigV2): BookingSnapshotV2 => ({
  timezone: ZONE,
  config: c,
  tables: [
    {
      id: "t",
      name: "T",
      capacity: 4,
      minCovers: 1,
      maxCovers: 4,
      isActive: true,
      priority: 1,
      sectionId: "main",
    },
  ],
  reservations: [],
  holds: [],
  settings: { maxPartySize: 6, pacingRules: [] },
});

function at(minute: number): Date {
  const instant = serviceDayInstant(DAY, minute, ZONE);
  if (!instant) throw new Error(`no such time: ${minute}`);
  return instant;
}

function signAt(c: AvailabilityConfigV2, minute: number): string | undefined {
  const now = at(minute);
  const day = resolveDaySummaryV2(snapshotOf(c), DAY);
  return openStateOnDay({
    weekly: deriveVenueOpenState({
      operatingHours: projectLegacyOperatingHoursV2(c, DAY) as unknown as OperatingHours,
      ianaTimezone: ZONE,
      now,
    }),
    day: { ...day, label: "", serviceCount: day.services.length },
    now,
    ianaTimezone: ZONE,
  })?.state;
}

/** The times a guest can book online, in minutes past the service day's midnight. */
const bookableIn = (c: AvailabilityConfigV2): number[] =>
  listSlotsV2(snapshotOf(c), DAY, 2, "online", MONTH_BEFORE)
    .filter((slot) => slot.available)
    .map((slot) => slot.minute);

describe("the hours in force: what guests are told and what they can book (#14564)", () => {
  describe.each(CASES)("$name", ({ config: c, open, closed, bookable, notBookable }) => {
    it("reads open and closed at the right times", () => {
      expect(open.map((m) => [m, signAt(c, m)])).toEqual(open.map((m) => [m, "open"]));
      expect(closed.filter((m) => signAt(c, m) === "open")).toEqual([]);
    });

    it("offers the right times", () => {
      const times = bookableIn(c);
      expect(bookable.filter((m) => !times.includes(m))).toEqual([]);
      expect(notBookable.filter((m) => times.includes(m))).toEqual([]);
    });

    it("never offers a time at which the sign reads closed", () => {
      expect(bookableIn(c).filter((m) => signAt(c, m) !== "open")).toEqual([]);
    });
  });
});
