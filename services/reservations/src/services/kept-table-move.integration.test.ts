import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { reservationService } from "./reservation.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof that a booking larger than its table can still be moved in time or made
 * smaller where it is, while every other move keeps the party-fit rule (#14523).
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

// The booking gate reads the real clock, so the date follows it.
const DAY = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
const OPEN = { open: "12:00", close: "23:00" };
const EVERY_DAY = {
  monday: OPEN,
  tuesday: OPEN,
  wednesday: OPEN,
  thursday: OPEN,
  friday: OPEN,
  saturday: OPEN,
  sunday: OPEN,
};
const at = (clock: string) => `${DAY}T${clock}:00.000Z`;

describe.skipIf(!DATABASE_URL)(
  "moving a booking its table is too small for (real Postgres)",
  () => {
    const venueId = `ktm-it-${randomUUID()}`;
    const ownTable = `ktm-own-${randomUUID()}`;
    const otherTable = `ktm-other-${randomUUID()}`;
    const bookingId = `ktm-res-${randomUUID()}`;
    let lockClient: pg.Client;

    function seed<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
        return work(tx);
      });
    }

    const update = (patch: Parameters<typeof reservationService.updateWithConflictCheck>[1]) =>
      runWithVenueContext(venueId, () =>
        reservationService.updateWithConflictCheck(bookingId, patch)
      );

    beforeAll(async () => {
      lockClient = new pg.Client({ connectionString: DATABASE_URL! });
      await lockClient.connect();
      await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
      await seed(async (tx) => {
        await tx.venue.create({
          // With opening hours, the availability gate judges the move too.
          data: {
            id: venueId,
            name: "Kept table IT",
            slug: venueId,
            ianaTimezone: "UTC",
            operatingHours: EVERY_DAY,
          },
        });
        await tx.table.createMany({
          data: [
            { id: ownTable, venueId, name: "Own", capacity: 4 },
            { id: otherTable, venueId, name: "Other", capacity: 4 },
          ],
        });
      });
    });

    beforeEach(async () => {
      await seed(async (tx) => {
        await tx.table.update({ where: { id: ownTable }, data: { isActive: true } });
        await tx.reservation.deleteMany({ where: { venueId } });
        await tx.reservation.create({
          data: {
            id: bookingId,
            venueId,
            tableId: ownTable,
            date: new Date(DAY),
            startTime: new Date(at("18:00")),
            endTime: new Date(at("20:00")),
            partySize: 6,
            status: "CONFIRMED",
          },
        });
      });
    });

    afterAll(async () => {
      try {
        await seed(async (tx) => {
          await tx.reservation.deleteMany({ where: { venueId } });
          await tx.table.deleteMany({ where: { venueId } });
          await tx.venue.deleteMany({ where: { id: venueId } });
        });
      } finally {
        await prisma.$disconnect();
        await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
        await lockClient.end();
      }
    });

    const later = { startTime: at("18:30"), endTime: at("20:30") };

    it.each([
      ["the time alone", later],
      [
        "the time, with table and party sent unchanged",
        { ...later, tableId: ownTable, partySize: 6 },
      ],
      ["the time, with a smaller party", { ...later, partySize: 5 }],
    ])("moves %s", async (_, patch) => {
      const result = await update(patch);
      expect(result).toMatchObject({ success: true, reservation: { tableId: ownTable } });
      expect(result.success && new Date(result.reservation.startTime).toISOString()).toBe(
        at("18:30")
      );
    });

    it("makes the party smaller though it still exceeds the table", async () => {
      expect(await update({ partySize: 5 })).toMatchObject({
        success: true,
        reservation: { partySize: 5 },
      });
    });

    it.each([
      ["a larger party", { partySize: 7 }],
      ["a larger party at another time", { ...later, partySize: 7 }],
      ["another table that is too small", { tableId: otherTable }],
    ])("still refuses %s", async (_, patch) => {
      expect(await update(patch)).toMatchObject({
        success: false,
        refusal: { kind: "party_does_not_fit" },
      });
    });

    describe("the times staff are offered for it (#14525)", () => {
      const NEXT_DAY = new Date(Date.parse(DAY) + 86_400_000).toISOString().slice(0, 10);
      const tablesAt = (partySize: number, day: string, staffMove = true) =>
        runWithVenueContext(venueId, async () => {
          const { slots } = await availabilityService.getDayAvailability(
            venueId,
            day,
            partySize,
            undefined,
            { excludeReservationId: bookingId, staffMove }
          );
          return slots
            .filter((slot) => slot.available && slot.time === `${day}T18:30:00.000Z`)
            .flatMap((slot) => slot.tables?.map((table) => table.id) ?? []);
        });

      it.each([
        ["its own day", 6, DAY],
        ["another day", 6, NEXT_DAY],
        ["a smaller party that is still too large", 5, DAY],
      ])("has its own table on %s", async (_, partySize, day) => {
        expect(await tablesAt(partySize, day)).toEqual([ownTable]);
      });

      it("has no table for a larger party", async () => {
        expect(await tablesAt(7, DAY)).toEqual([]);
      });

      it("has no table for a guest changing it online", async () => {
        expect(await tablesAt(6, DAY, false)).toEqual([]);
      });

      it("counts the days its own table is free", async () => {
        const days = await runWithVenueContext(venueId, () =>
          availabilityService.getAvailableDates(venueId, DAY, NEXT_DAY, 6, {
            excludeReservationId: bookingId,
            staffMove: true,
          })
        );
        expect(days.map((day) => day.hasAvailability)).toEqual([true, true]);
      });
    });

    it("still refuses a move on a table that was retired", async () => {
      await seed((tx) => tx.table.update({ where: { id: ownTable }, data: { isActive: false } }));
      expect(await update(later)).toMatchObject({ success: false });
    });
  }
);
