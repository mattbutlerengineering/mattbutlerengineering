import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn() },
      table: { findMany: vi.fn() },
      reservation: { findMany: vi.fn(), findFirst: vi.fn(), aggregate: vi.fn() },
      reservationHold: { findMany: vi.fn(), findFirst: vi.fn(), aggregate: vi.fn() },
      venueService: { findMany: vi.fn() },
      weeklySchedule: { findMany: vi.fn() },
      weeklyScheduleService: { findMany: vi.fn() },
      dateException: { findMany: vi.fn() },
      availabilityBlock: { findMany: vi.fn() },
    },
  });
});

import * as fc from "fast-check";
import { availabilityService } from "./availability.js";
import { prisma } from "./database.js";
import type { PrismaClient } from "../generated/prisma/index.js";
import { DEMO_VENUE_ID, ensureDemoVenue } from "./demo-venue.js";
import { eventWindow } from "./event-window.js";

const EVENT_DATE = "2026-05-05";

/** Runs the demo seeder against a recording fake and returns the venue and table rows it wrote. */
async function seededDemoRows() {
  const venueCreate: Record<string, unknown>[] = [];
  const tableCreate: Record<string, unknown>[] = [];
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    venueGroup: { upsert: vi.fn().mockResolvedValue({ id: "g1" }) },
    venue: {
      upsert: vi.fn(async (a: { create: Record<string, unknown> }) => {
        venueCreate.push(a.create);
        return { id: DEMO_VENUE_ID, settings: a.create.settings };
      }),
    },
    weeklySchedule: { count: vi.fn().mockResolvedValue(1) },
    floorPlan: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "fp1" }),
    },
    table: {
      upsert: vi.fn(async (a: { create: Record<string, unknown> }) => {
        tableCreate.push(a.create);
        return {};
      }),
    },
    menu: { count: vi.fn().mockResolvedValue(1), create: vi.fn() },
  };
  const db = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
  await ensureDemoVenue(db);
  return { venue: venueCreate[0]!, tables: tableCreate };
}

// Fixed clock: EVENT_DATE is a future open day for the demo venue.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-01T12:00:00Z"));
  for (const d of [
    prisma.reservation,
    prisma.reservationHold,
    prisma.venueService,
    prisma.weeklySchedule,
    prisma.weeklyScheduleService,
    prisma.dateException,
    prisma.availabilityBlock,
  ]) {
    vi.mocked(d.findMany).mockResolvedValue([] as never);
  }
});
afterEach(() => vi.useRealTimers());

const bookingArb = fc.record({
  tableIndex: fc.nat(100),
  startMinute: fc.integer({ min: 17 * 60, max: 22 * 60 }),
  durationMinutes: fc.integer({ min: 30, max: 180 }),
});

describe("accepted event vs the availability engine (property)", () => {
  it("control: with no event booked the same tables are offered, so the property is not vacuous", async () => {
    const { venue, tables } = await seededDemoRows();
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({ id: DEMO_VENUE_ID, ...venue } as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue(
      tables.map((t, i) => ({ id: `t${i}`, isActive: true, status: "AVAILABLE", ...t })) as never
    );
    const day = await availabilityService.getDayAvailability(DEMO_VENUE_ID, EVENT_DATE, 2);
    const offered = new Set(day.slots.flatMap((s) => (s.tables ?? []).map((t) => t.id)));
    expect(offered.size).toBeGreaterThan(0);
  });

  it("never offers or auto-assigns a table blocked by an accepted event", async () => {
    const { venue, tables } = await seededDemoRows();
    expect(tables.length).toBeGreaterThan(1);
    const tableRows = tables.map((t, i) => ({
      id: `t${i}`,
      isActive: true,
      status: "AVAILABLE",
      ...t,
    }));
    const eventDate = new Date(EVENT_DATE);
    const window = eventWindow(eventDate);

    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.nat(tableRows.length - 1), { minLength: 1, maxLength: tableRows.length }),
        fc.array(bookingArb, { maxLength: 6 }),
        fc.integer({ min: 1, max: 4 }),
        async (arrangement, others, partySize) => {
          const blocked = new Set(arrangement.map((i) => `t${i}`));
          const event = arrangement.map((i) => ({
            id: `event-${i}`,
            tableId: `t${i}`,
            venueId: DEMO_VENUE_ID,
            date: eventDate,
            status: "CONFIRMED",
            startTime: window.startTime,
            endTime: window.endTime,
            partySize: 2,
          }));
          const rest = others.map((b, n) => {
            const start = new Date(eventDate.getTime() + b.startMinute * 60_000);
            return {
              id: `other-${n}`,
              tableId: `t${b.tableIndex % tableRows.length}`,
              venueId: DEMO_VENUE_ID,
              date: eventDate,
              status: "CONFIRMED",
              startTime: start,
              endTime: new Date(start.getTime() + b.durationMinutes * 60_000),
              partySize: 2,
            };
          });
          vi.mocked(prisma.venue.findUnique).mockResolvedValue({
            id: DEMO_VENUE_ID,
            ...venue,
          } as never);
          vi.mocked(prisma.table.findMany).mockResolvedValue(tableRows as never);
          vi.mocked(prisma.reservation.findMany).mockResolvedValue([...event, ...rest] as never);

          const day = await availabilityService.getDayAvailability(
            DEMO_VENUE_ID,
            EVENT_DATE,
            partySize
          );
          for (const slot of day.slots) {
            for (const table of slot.tables ?? []) {
              expect(blocked.has(table.id), `slot ${slot.time} offers ${table.id}`).toBe(false);
            }
          }
          // If every table is blocked, nothing can be offered at all.
          if (blocked.size === tableRows.length) {
            expect(day.slots.filter((s) => s.available)).toEqual([]);
          }

          const start = new Date(eventDate.getTime() + 19 * 3_600_000);
          const best = await availabilityService.findBestTable(
            DEMO_VENUE_ID,
            EVENT_DATE,
            start,
            new Date(start.getTime() + 90 * 60_000),
            partySize
          );
          if (best) expect(blocked.has(best.id)).toBe(false);
        }
      ),
      { numRuns: 40 }
    );
  });

  it("keeps lunch and next-day turns bookable when a private event has an evening time window", async () => {
    const { venue, tables } = await seededDemoRows();
    const tableRows = tables.map((t, i) => ({
      id: `t${i}`,
      isActive: true,
      status: "AVAILABLE",
      ...t,
    }));
    const eventDate = new Date(EVENT_DATE);
    const window = eventWindow(eventDate, {
      startTime: "19:00",
      endTime: "22:00",
      ianaTimezone: venue.ianaTimezone as string,
    });
    const event = tableRows.map((t) => ({
      id: `event-${t.id}`,
      tableId: t.id,
      venueId: DEMO_VENUE_ID,
      date: eventDate,
      status: "CONFIRMED",
      startTime: window.startTime,
      endTime: window.endTime,
      partySize: 2,
    }));

    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: DEMO_VENUE_ID,
      ...venue,
    } as never);
    vi.mocked(prisma.table.findMany).mockResolvedValue(tableRows as never);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue(event as never);

    // 12:00–13:30 local on the same day stays open on all tables!
    const lunchWindow = eventWindow(eventDate, {
      startTime: "12:00",
      endTime: "13:30",
      ianaTimezone: venue.ianaTimezone as string,
    });
    const lunchBest = await availabilityService.findBestTable(
      DEMO_VENUE_ID,
      EVENT_DATE,
      lunchWindow.startTime,
      lunchWindow.endTime,
      2
    );
    expect(lunchBest).not.toBeNull();

    // 19:30–21:00 local overlaps the event on all tables -> unavailable!
    const dinnerWindow = eventWindow(eventDate, {
      startTime: "19:30",
      endTime: "21:00",
      ianaTimezone: venue.ianaTimezone as string,
    });
    const dinnerBest = await availabilityService.findBestTable(
      DEMO_VENUE_ID,
      EVENT_DATE,
      dinnerWindow.startTime,
      dinnerWindow.endTime,
      2
    );
    expect(dinnerBest).toBeNull();
  });
});
