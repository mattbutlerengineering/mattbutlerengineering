import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type * as Engine from "@mbe/availability";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn() },
      table: { findMany: vi.fn() },
      reservation: { findMany: vi.fn() },
      reservationHold: { findMany: vi.fn() },
      weeklySchedule: { findMany: vi.fn() },
      venueService: { findMany: vi.fn() },
      weeklyScheduleService: { findMany: vi.fn() },
      dateException: { findMany: vi.fn() },
      availabilityBlock: { findMany: vi.fn() },
    },
  });
});

vi.mock("@mbe/availability", async (importOriginal) => {
  const actual = await importOriginal<typeof Engine>();
  return { ...actual, listSlotsV2: vi.fn(actual.listSlotsV2) };
});

import { listSlotsV2 } from "@mbe/availability";
import { availabilityService, type ListingOptions } from "./availability.js";
import { prisma } from "./database.js";

/**
 * `getClosedDates` (#9971) must close exactly the dates the full slot listing
 * (`getAvailableDates`) closes. Each scenario runs both over the same rows and
 * compares, so a layer that changes the answer cannot slip past the cheap path.
 */

const VENUE_ID = "venue-1";
// Fixed clock: every date below is relative to this instant, not the wall clock.
const FIXED_NOW = new Date("2026-05-01T12:00:00Z");
// 2026-05-03 is a Sunday; four weeks to Saturday 05-30.
const FROM = "2026-05-03";
const TO = "2026-05-30";

const LEGACY_HOURS = {
  monday: { open: "11:00", close: "22:00" },
  tuesday: { open: "11:00", close: "22:00" },
  wednesday: { open: "11:00", close: "22:00" },
  thursday: { open: "11:00", close: "22:00" },
  friday: { open: "11:00", close: "23:00" },
  saturday: { open: "10:00", close: "23:00" },
  sunday: { open: "10:00", close: "21:00", closed: true },
};

function venueRow(overrides: Record<string, unknown> = {}) {
  return {
    id: VENUE_ID,
    name: "Test Restaurant",
    slug: "test-restaurant",
    ianaTimezone: "America/New_York",
    settings: null,
    availabilityVersion: 1,
    operatingHours: LEGACY_HOURS,
    ...overrides,
  };
}

const TABLE_ROW = {
  id: "table-1",
  name: "Table 1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 6,
  isActive: true,
  priority: 5,
};

const day = (date: string) => new Date(`${date}T00:00:00Z`);

/** A `date_exceptions` row as Prisma returns it. */
function exception(id: string, kind: string, on: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind,
    startsOn: day(on),
    endsOn: day(on),
    scheduleId: null,
    services: null,
    pacingCap: null,
    bookingOpensAt: null,
    source: "manual",
    holidayKey: null,
    guestMessage: null,
    staffNote: null,
    expiresAt: null,
    deletedAt: null,
    ...overrides,
  };
}

/** An `availability_blocks` row as Prisma returns it. */
function block(
  id: string,
  targetKind: string,
  on: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    targetKind,
    venueServiceId: null,
    channels: [],
    sectionId: null,
    startsOn: day(on),
    endsOn: day(on),
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    guestMessage: null,
    staffNote: null,
    expiresAt: null,
    deletedAt: null,
    tables: [],
    ...overrides,
  };
}

const SEATING = { version: 1, interval: 60 };
const LUNCH = { id: "vs-lunch", name: "Lunch" };
const DINNER = { id: "vs-dinner", name: "Dinner" };

function hours(venueServiceId: string, opensAt: number, lastSeatingAt: number, closesAt: number) {
  return { venueServiceId, opensAt, lastSeatingAt, closesAt, seating: SEATING };
}

function weeklyServiceRows(
  prefix: string,
  weeklyScheduleId: string,
  weekdays: number[],
  h: ReturnType<typeof hours>
) {
  return weekdays.map((weekday) => ({
    id: `${prefix}-${weekday}`,
    venueId: VENUE_ID,
    weeklyScheduleId,
    weekday,
    ...h,
    bookingTypes: ["online", "phone"],
    rules: {},
  }));
}

const weeklySchedule = (id: string, isDefault = false) => ({
  id,
  venueId: VENUE_ID,
  name: id,
  isDefault,
  archivedAt: null,
});

/**
 * A venue on V2 availability rows, one layer per date:
 * - regular week: Lunch + Dinner Monday to Saturday; Sunday has no rows (closed);
 * - seasonal: an alternate "summer" schedule (Lunch only, Sunday to Friday) for 05-17..05-23;
 * - use_schedule: Sunday 05-10 runs the holiday schedule (reopens a closed weekday);
 * - different_hours: Sunday 05-24 reopens for Dinner; Tuesday 05-12 runs no service at all;
 * - closures/blocks: whole venue 05-14 (message), a short window 05-15 (open, shorter),
 *   Dinner only 05-16 (Lunch left), the only table 05-19 (tables never close a date),
 *   online booking 05-21 (that day only, not a pause), a whole-day Tonight stop 05-27.
 */
const ROWS = {
  weeklySchedules: [
    weeklySchedule("regular", true),
    weeklySchedule("summer"),
    weeklySchedule("holiday"),
  ],
  venueServices: [LUNCH, DINNER].map((v, position) => ({
    ...v,
    venueId: VENUE_ID,
    position,
    archivedAt: null,
  })),
  weeklyScheduleServices: [
    ...weeklyServiceRows(
      "wss-r-lunch",
      "regular",
      [1, 2, 3, 4, 5, 6],
      hours(LUNCH.id, 660, 780, 840)
    ),
    ...weeklyServiceRows(
      "wss-r-dinner",
      "regular",
      [1, 2, 3, 4, 5, 6],
      hours(DINNER.id, 1080, 1260, 1320)
    ),
    ...weeklyServiceRows(
      "wss-s-lunch",
      "summer",
      [0, 1, 2, 3, 4, 5],
      hours(LUNCH.id, 690, 810, 870)
    ),
    ...weeklyServiceRows(
      "wss-h-dinner",
      "holiday",
      [0, 1, 2, 3, 4, 5, 6],
      hours(DINNER.id, 1020, 1140, 1200)
    ),
  ],
  dateExceptions: [
    exception("exc-summer", "use_schedule", "2026-05-17", {
      endsOn: day("2026-05-22"),
      scheduleId: "summer",
    }),
    exception("exc-holiday", "use_schedule", "2026-05-10", { scheduleId: "holiday" }),
    exception("exc-special-open", "different_hours", "2026-05-24", {
      services: {
        version: 1,
        services: [{ ...hours(DINNER.id, 1080, 1200, 1260), bookingTypes: ["online"] }],
      },
    }),
    exception("exc-special-none", "different_hours", "2026-05-12", {
      services: { version: 1, services: [] },
      guestMessage: "Private hire",
    }),
    exception("exc-closed", "closed", "2026-05-14", { guestMessage: "Burst pipe" }),
  ],
  availabilityBlocks: [
    block("blk-window", "venue", "2026-05-15", { window: { version: 1, from: 1200, to: 1260 } }),
    block("blk-dinner", "service", "2026-05-16", { venueServiceId: DINNER.id }),
    block("blk-tables", "table", "2026-05-19", { tables: [{ tableId: "table-1" }] }),
    block("blk-online", "channel", "2026-05-21", { channels: ["online"] }),
    block("blk-tonight", "venue", "2026-05-27", {
      source: "tonight",
      window: { version: 1, from: 0, to: 1440 },
    }),
  ],
};

interface Scenario {
  name: string;
  venue?: Record<string, unknown>;
  rows?: Partial<typeof ROWS>;
}

/** One snapshot's worth of rows; `mockResolvedValue` so both listings read the same data. */
function stub({ venue, rows = {} }: Scenario) {
  vi.mocked(prisma.venue.findUnique).mockResolvedValue(venueRow(venue) as never);
  vi.mocked(prisma.table.findMany).mockResolvedValue([TABLE_ROW] as never);
  vi.mocked(prisma.weeklySchedule.findMany).mockResolvedValue(
    (rows.weeklySchedules ?? []) as never
  );
  vi.mocked(prisma.venueService.findMany).mockResolvedValue((rows.venueServices ?? []) as never);
  vi.mocked(prisma.weeklyScheduleService.findMany).mockResolvedValue(
    (rows.weeklyScheduleServices ?? []) as never
  );
  vi.mocked(prisma.dateException.findMany).mockResolvedValue((rows.dateExceptions ?? []) as never);
  vi.mocked(prisma.availabilityBlock.findMany).mockResolvedValue(
    (rows.availabilityBlocks ?? []) as never
  );
}

// Booking window: 7 days ahead (14 for a member), so most of the range is past it.
const WINDOWED = { maxAdvanceBooking: 7, memberLeadDays: 7, minAdvanceBooking: 2 };

const SCENARIOS: Scenario[] = [
  { name: "rows: every layer across four weeks", rows: ROWS },
  { name: "rows: every layer, inside a booking window", rows: ROWS, venue: { settings: WINDOWED } },
  { name: "legacy hours: an open week with a closed regular weekday" },
  {
    name: "legacy hours under date exceptions and blocks",
    rows: {
      dateExceptions: ROWS.dateExceptions.filter((e) => e.kind === "closed"),
      availabilityBlocks: ROWS.availabilityBlocks,
    },
  },
  {
    name: "a pause of online booking until reopened",
    venue: { settings: { phone: "(555) 123-4567" } },
    rows: {
      availabilityBlocks: [
        block("blk-pause", "channel", "2026-05-05", {
          channels: ["online"],
          endsOn: null,
        }),
      ],
    },
  },
  { name: "a venue that never set hours", venue: { operatingHours: null } },
  { name: "a venue whose legacy hours cannot be read", venue: { operatingHours: { version: 7 } } },
];

const OPTIONS: { name: string; options: ListingOptions }[] = [
  { name: "a guest", options: {} },
  { name: "a verified member", options: { member: true } },
];

async function fullListingClosures(partySize: number, options: ListingOptions) {
  const full = await availabilityService.getAvailableDates(VENUE_ID, FROM, TO, partySize, options);
  return full.flatMap(({ date, closure }) => (closure ? [{ date, closure }] : []));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED_NOW);
  for (const delegate of [prisma.reservation, prisma.reservationHold]) {
    vi.mocked(delegate.findMany).mockResolvedValue([] as never);
  }
});
afterEach(() => {
  vi.useRealTimers();
});

describe("availabilityService.getClosedDates", () => {
  describe.each(OPTIONS)("for $name", ({ options }) => {
    it.each(SCENARIOS)("matches the full listing's closures: $name", async (scenario) => {
      stub(scenario);
      // A party no table seats too: the full listing offers nothing, closures must not move.
      for (const partySize of [2, 12]) {
        const expected = await fullListingClosures(partySize, options);

        const closed = await availabilityService.getClosedDates(
          VENUE_ID,
          FROM,
          TO,
          partySize,
          options
        );

        expect(closed).toEqual(expected);
      }
    });
  });

  it("still lists an all-day closure while online booking is paused", async () => {
    stub({
      name: "paused over a closure",
      rows: {
        availabilityBlocks: [
          block("blk-pause", "channel", "2026-05-05", { channels: ["online"], endsOn: null }),
          block("blk-venue", "venue", "2026-05-14", { guestMessage: "Burst pipe" }),
        ],
      },
    });

    const closed = await availabilityService.getClosedDates(VENUE_ID, FROM, TO, 2);

    expect(closed).toContainEqual({
      date: "2026-05-14",
      closure: { message: "Burst pipe", allDay: true },
    });
  });

  it("closes the dates each rows layer closes, and only those", async () => {
    stub({ name: "rows", rows: ROWS });

    const closed = await availabilityService.getClosedDates(VENUE_ID, FROM, TO, 2);

    expect(closed).toEqual([
      {
        date: "2026-05-03",
        closure: { message: "Closed on this date.", isDefault: true, allDay: true },
      },
      { date: "2026-05-12", closure: { message: "Private hire", allDay: true } },
      { date: "2026-05-14", closure: { message: "Burst pipe", allDay: true } },
      { date: "2026-05-21", closure: { message: "Closed on this date.", isDefault: true } },
      {
        date: "2026-05-27",
        closure: { message: "Closed on this date.", isDefault: true, allDay: true },
      },
    ]);
  });

  it("lists slots only for dates a rule closes", async () => {
    stub({ name: "rows", rows: ROWS });

    await availabilityService.getClosedDates(VENUE_ID, FROM, TO, 2);

    const listedDates = vi.mocked(listSlotsV2).mock.calls.map(([, date]) => date);
    // Rule-closed: the closed Sunday, the no-service special date and five closures.
    // The partial ones (05-15, 05-16) are listed to find a seating left; open days never are.
    expect(listedDates.sort()).toEqual([
      "2026-05-03",
      "2026-05-12",
      "2026-05-14",
      "2026-05-15",
      "2026-05-16",
      "2026-05-21",
      "2026-05-27",
    ]);
  });

  it("returns no dates when the venue is gone", async () => {
    stub({ name: "gone" });
    vi.mocked(prisma.venue.findUnique).mockResolvedValue(null as never);

    expect(await availabilityService.getClosedDates(VENUE_ID, FROM, TO, 2)).toEqual([]);
  });
});

describe("getOpenHours (#14540)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: FIXED_NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const openHours = async (scenario: Scenario) => {
    stub(scenario);
    const days = await availabilityService.getOpenHours(VENUE_ID, FROM, TO);
    return new Map(days.map((d) => [d.date, d.windows]));
  };

  it("gives each date the hours the venue really keeps", async () => {
    const hoursOn = await openHours({ name: "rows", rows: ROWS });

    expect(hoursOn.size).toBe(28);
    // A regular Monday: closed between Lunch and Dinner, as in the weekly hours' periods.
    expect(hoursOn.get("2026-05-11")).toEqual([
      { from: 660, to: 840 },
      { from: 1080, to: 1320 },
    ]);
    // Closed for an hour in the evening.
    expect(hoursOn.get("2026-05-15")).toEqual([
      { from: 660, to: 840 },
      { from: 1080, to: 1200 },
      { from: 1260, to: 1320 },
    ]);
    // Dinner closed, Lunch still on.
    expect(hoursOn.get("2026-05-16")).toEqual([{ from: 660, to: 840 }]);
    // Special hours on a Sunday that is normally closed.
    expect(hoursOn.get("2026-05-24")).toEqual([{ from: 1080, to: 1260 }]);
    // Only online booking is off: the doors stay open.
    expect(hoursOn.get("2026-05-21")).toEqual([{ from: 690, to: 870 }]);
  });

  it("gives no hours on a date the venue is shut", async () => {
    const hoursOn = await openHours({ name: "rows", rows: ROWS });

    for (const date of ["2026-05-03", "2026-05-12", "2026-05-14", "2026-05-27"]) {
      expect(hoursOn.get(date)).toEqual([]);
    }
  });

  it("says nothing about a venue that never set hours, but still reports a closure", async () => {
    const hoursOn = await openHours({
      name: "unset",
      venue: { operatingHours: null },
      rows: { availabilityBlocks: [block("blk-shut", "venue", "2026-05-14")] },
    });

    expect([...hoursOn]).toEqual([["2026-05-14", []]]);
  });
});
