import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn() },
      table: { findMany: vi.fn() },
      reservation: { findMany: vi.fn() },
      reservationHold: { findMany: vi.fn() },
      schedule: { findMany: vi.fn() },
      venueService: { findMany: vi.fn() },
      scheduleService: { findMany: vi.fn() },
      scheduleAssignment: { findMany: vi.fn() },
      dateRule: { findMany: vi.fn() },
    },
  });
});

import { availabilityService } from "./availability.js";
import { prisma } from "./database.js";

/**
 * Staff slot listings carry the party sizes each seating can take (#11537): the sizes for which
 * the same engine that lists slots finds a free table. Tuesday 2026-05-05, America/New_York.
 * Dinner seats at 22:00Z and 23:00Z.
 */

const VENUE_ID = "venue-1";
const DATE = "2026-05-05";
const SEVEN_PM = "2026-05-05T23:00:00.000Z";
const SIX_PM = "2026-05-05T22:00:00.000Z";

function table(id: string, capacity: number, minCovers: number, maxCovers: number) {
  return {
    id,
    name: id,
    tableNumber: id,
    capacity,
    minCovers,
    maxCovers,
    location: "Main Floor",
    isActive: true,
    priority: 5,
    status: "AVAILABLE",
    venueId: VENUE_ID,
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function stubVenue(settings: Record<string, unknown> | null = null) {
  vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
    id: VENUE_ID,
    name: "Test Restaurant",
    slug: "test-restaurant",
    ianaTimezone: "America/New_York",
    settings,
    operatingHours: null,
  } as never);
}

function stubTables(...tables: ReturnType<typeof table>[]) {
  vi.mocked(prisma.table.findMany).mockResolvedValueOnce(tables as never);
}

/** One regular Dinner service, seatings at 18:00 and 19:00 local. */
function stubDinner() {
  vi.mocked(prisma.schedule.findMany).mockResolvedValueOnce([
    {
      id: "s1",
      venueId: VENUE_ID,
      name: "Regular week",
      kind: "regular",
      isRegular: true,
      archivedAt: null,
    },
  ] as never);
  vi.mocked(prisma.venueService.findMany).mockResolvedValueOnce([
    { id: "vs-dinner", name: "Dinner", venueId: VENUE_ID, position: 0, archivedAt: null },
  ] as never);
  vi.mocked(prisma.scheduleService.findMany).mockResolvedValueOnce([
    {
      id: "ss0",
      venueId: VENUE_ID,
      scheduleId: "s1",
      venueServiceId: "vs-dinner",
      opensAt: 1080,
      lastSeatingAt: 1140,
      closesAt: 1200,
      seating: { version: 1, interval: 60 },
      bookingTypes: ["online", "phone"],
      rules: {},
    },
  ] as never);
  vi.mocked(prisma.scheduleAssignment.findMany).mockResolvedValueOnce([
    {
      id: "a1",
      venueId: VENUE_ID,
      scheduleId: "s1",
      weekdays: [2],
      startsOn: null,
      endsOn: null,
      precedence: 0,
    },
  ] as never);
}

/** A booking on `tableId` from 22:00Z for 30 minutes: it blocks the 18:00 seating only. */
function bookingAtSix(tableId: string) {
  return {
    id: `res-${tableId}`,
    tableId,
    startTime: new Date(SIX_PM),
    endTime: new Date("2026-05-05T22:30:00Z"),
    partySize: 2,
  };
}

const A_TABLE_FOR_TWO = table("two-top", 2, 1, 2);
const A_TABLE_FOR_SIX = table("six-top", 6, 3, 6);

async function slotsWithSizes(partySize = 2, options: { partySizeBounds?: boolean } = {}) {
  const day = await availabilityService.getDayAvailability(
    VENUE_ID,
    DATE,
    partySize,
    undefined,
    options
  );
  return day.slots.map((s) => ({ time: s.time, available: s.available, sizes: s.partySizes }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-01T12:00:00Z"));
  for (const delegate of [
    prisma.reservation,
    prisma.reservationHold,
    prisma.schedule,
    prisma.venueService,
    prisma.scheduleService,
    prisma.scheduleAssignment,
    prisma.dateRule,
  ]) {
    vi.mocked(delegate.findMany).mockResolvedValue([] as never);
  }
});
afterEach(() => {
  vi.useRealTimers();
});

describe("getDayAvailability with partySizeBounds", () => {
  it("gives each seating the smallest and largest party a free table takes", async () => {
    stubVenue();
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, A_TABLE_FOR_SIX);

    expect(await slotsWithSizes(2, { partySizeBounds: true })).toEqual([
      { time: SIX_PM, available: true, sizes: { min: 1, max: 6 } },
      { time: SEVEN_PM, available: true, sizes: { min: 1, max: 6 } },
    ]);
  });

  it("leaves out sizes whose only fitting table is booked at that seating", async () => {
    stubVenue();
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, A_TABLE_FOR_SIX);
    vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
      bookingAtSix("six-top"),
    ] as never);

    expect(await slotsWithSizes(2, { partySizeBounds: true })).toEqual([
      { time: SIX_PM, available: true, sizes: { min: 1, max: 2 } },
      { time: SEVEN_PM, available: true, sizes: { min: 1, max: 6 } },
    ]);
  });

  it("gives an unavailable seating no bounds", async () => {
    stubVenue();
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, A_TABLE_FOR_SIX);
    vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
      bookingAtSix("two-top"),
      bookingAtSix("six-top"),
    ] as never);

    expect(await slotsWithSizes(2, { partySizeBounds: true })).toEqual([
      { time: SIX_PM, available: false, sizes: undefined },
      { time: SEVEN_PM, available: true, sizes: { min: 1, max: 6 } },
    ]);
  });

  it("gives no bounds to a seating unavailable for the queried size, whatever other sizes fit", async () => {
    stubVenue();
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, A_TABLE_FOR_SIX);
    vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
      bookingAtSix("six-top"),
    ] as never);

    expect(await slotsWithSizes(6, { partySizeBounds: true })).toEqual([
      { time: SIX_PM, available: false, sizes: undefined },
      { time: SEVEN_PM, available: true, sizes: { min: 1, max: 6 } },
    ]);
  });

  it("reports the extremes when table covers leave a gap (pinned: 3 is inside 1..6 but refused)", async () => {
    stubVenue();
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, table("big-top", 6, 4, 6));

    expect(await slotsWithSizes(2, { partySizeBounds: true })).toEqual([
      { time: SIX_PM, available: true, sizes: { min: 1, max: 6 } },
      { time: SEVEN_PM, available: true, sizes: { min: 1, max: 6 } },
    ]);
  });

  it("gives no bounds, and does not throw, when no table is active", async () => {
    stubVenue();
    stubDinner();
    stubTables({ ...A_TABLE_FOR_TWO, isActive: false });

    expect(await slotsWithSizes(2, { partySizeBounds: true })).toEqual([]);
  });

  it("stops at the venue's party limit", async () => {
    stubVenue({ maxPartySize: 4 });
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, A_TABLE_FOR_SIX);

    expect(await slotsWithSizes(2, { partySizeBounds: true })).toEqual([
      { time: SIX_PM, available: true, sizes: { min: 1, max: 4 } },
      { time: SEVEN_PM, available: true, sizes: { min: 1, max: 4 } },
    ]);
  });

  it("adds nothing unless asked, so the guest listing is unchanged", async () => {
    stubVenue();
    stubDinner();
    stubTables(A_TABLE_FOR_TWO, A_TABLE_FOR_SIX);

    const day = await availabilityService.getDayAvailability(VENUE_ID, DATE, 2);
    expect(day.slots.every((s) => !("partySizes" in s))).toBe(true);
  });
});
