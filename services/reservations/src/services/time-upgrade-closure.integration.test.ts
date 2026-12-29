import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { evaluateTimeUpgradeOpening } from "./time-upgrade-matcher.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof that a real emergency close (a whole-day venue block)
 * stops a time upgrade, while the permission `venues.host_emergency_close`
 * alone does not (#14511).
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

// The booking gate reads the real clock, so the dates follow it.
const NOW = new Date();
const daysAhead = (days: number) =>
  new Date(NOW.getTime() + days * 86_400_000).toISOString().slice(0, 10);
const OPEN_DAY = daysAhead(10);
const CLOSED_DAY = daysAhead(11);

describe.skipIf(!DATABASE_URL)("time upgrades and closures (real Postgres)", () => {
  const venueId = `tuc-it-${randomUUID()}`;
  const targetTableId = `tuc-target-${randomUUID()}`;
  const originalTableId = `tuc-original-${randomUUID()}`;
  let lockClient: pg.Client;

  function seed<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      return work(tx);
    });
  }

  /** A confirmed 19:00 booking whose guest asked to be moved to 18:00. */
  async function seedOptedInBooking(tx: Prisma.TransactionClient, day: string): Promise<void> {
    const original = {
      startTime: new Date(`${day}T19:00:00Z`),
      endTime: new Date(`${day}T20:30:00Z`),
    };
    const reservation = await tx.reservation.create({
      data: {
        id: `tuc-${day}-${venueId}`,
        venueId,
        tableId: originalTableId,
        date: new Date(day),
        ...original,
        partySize: 2,
        status: "CONFIRMED",
        guestEmail: "guest@example.com",
      },
    });
    await tx.reservationTimeUpgradeAuthorization.create({
      data: {
        venueId,
        reservationId: reservation.id,
        explicitOptIn: true,
        serviceDate: day,
        originalStartTime: original.startTime,
        originalEndTime: original.endTime,
        targetStartTime: new Date(`${day}T18:00:00Z`),
        targetEndTime: new Date(`${day}T19:30:00Z`),
        targetLocalTime: "18:00",
        ianaTimezone: "UTC",
        partySize: 2,
        durationMinutes: 90,
        authorizedAt: NOW,
        expiresAt: new Date(`${day}T17:00:00Z`),
      },
    });
  }

  /** 18:00 opens on the target table; returns the outcome and where the booking now starts. */
  async function openSixOClock(day: string) {
    const result = await evaluateTimeUpgradeOpening({
      eventKey: `tuc-open-${day}`,
      venueId,
      source: "hold_release",
      serviceDate: day,
      slotStartTime: new Date(`${day}T18:00:00Z`),
      tableId: targetTableId,
      occurredAt: NOW,
      now: NOW,
      availableChannels: { emailEnabled: true, smsEnabled: false },
    });
    const booking = await runWithVenueContext(venueId, () =>
      prisma.reservation.findUniqueOrThrow({
        where: { id: `tuc-${day}-${venueId}` },
        select: { startTime: true, tableId: true },
      })
    );
    return { outcome: result.outcome, booking };
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    await seed(async (tx) => {
      await tx.venue.create({
        data: {
          id: venueId,
          name: "Upgrade closure IT",
          slug: venueId,
          ianaTimezone: "UTC",
          timeUpgradeMode: "ACTIVE",
          hostEmergencyClose: true,
        },
      });
      await tx.table.createMany({
        data: [
          { id: targetTableId, venueId, name: "Target", capacity: 2 },
          { id: originalTableId, venueId, name: "Original", capacity: 2 },
        ],
      });
      const weekly = await tx.weeklySchedule.create({
        data: { venueId, name: "Regular", isDefault: true },
      });
      const service = await tx.venueService.create({ data: { venueId, name: "Dinner" } });
      await tx.weeklyScheduleService.createMany({
        data: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          venueId,
          weeklyScheduleId: weekly.id,
          venueServiceId: service.id,
          weekday,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        })),
      });
      await tx.availabilityBlock.create({
        data: {
          venueId,
          targetKind: "venue",
          startsOn: new Date(CLOSED_DAY),
          endsOn: new Date(CLOSED_DAY),
          source: "manual",
          createdBy: "time-upgrade-closure-it",
        },
      });
      await seedOptedInBooking(tx, OPEN_DAY);
      await seedOptedInBooking(tx, CLOSED_DAY);
    });
  });

  afterAll(async () => {
    try {
      await seed(async (tx) => {
        await tx.reservation.deleteMany({ where: { venueId } });
        await tx.availabilityBlock.deleteMany({ where: { venueId } });
        await tx.weeklyScheduleService.deleteMany({ where: { venueId } });
        await tx.weeklySchedule.deleteMany({ where: { venueId } });
        await tx.venueService.deleteMany({ where: { venueId } });
        await tx.table.deleteMany({ where: { venueId } });
        await tx.venue.deleteMany({ where: { id: venueId } });
      });
    } finally {
      await prisma.$disconnect();
      await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
      await lockClient.end();
    }
  });

  it("moves the guest when Hosts may close but the venue is open", async () => {
    const { outcome, booking } = await openSixOClock(OPEN_DAY);
    expect(outcome).toBe("moved");
    expect(booking).toEqual({
      startTime: new Date(`${OPEN_DAY}T18:00:00Z`),
      tableId: targetTableId,
    });
  });

  it("leaves the guest where they are when the venue is closed that day", async () => {
    const { outcome, booking } = await openSixOClock(CLOSED_DAY);
    expect(outcome).toBe("no_match");
    expect(booking).toEqual({
      startTime: new Date(`${CLOSED_DAY}T19:00:00Z`),
      tableId: originalTableId,
    });
  });
});
