import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { prisma } from "./database.js";
import { reservationService } from "./reservation.js";
import { tableService } from "./table.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { waitlistService } from "./waitlist.js";

/**
 * Real-Postgres proof of #14357 and #14359: the conflict checks, the quoted waits and the bookings
 * list read who has left from the table history, across the real walk-in transaction.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("a party that leaves early frees its table (real Postgres)", () => {
  const venueId = `departed-it-${randomUUID()}`;
  let lockClient: pg.Client;

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  const newTable = async (name: string): Promise<string> =>
    (await prisma.table.create({ data: { venueId, name, capacity: 4 } })).id;

  const seat = (tableId: string, guestName: string) =>
    reservationService.createWalkIn({ venueId, tableId, partySize: 2, guestName });

  const clear = async (tableId: string): Promise<void> => {
    for (const status of ["DIRTY", "READY", "AVAILABLE"]) {
      await tableService.updateStatus(tableId, status);
    }
  };

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(() =>
      prisma.venue.create({
        data: { id: venueId, name: "Departed IT", slug: venueId, ianaTimezone: "UTC" },
      })
    );
  });

  afterAll(async () => {
    // The event logs are append-only for the app role, so clean up as the owner.
    await lockClient.query("SELECT set_config('app.venue_id', $1, false)", [venueId]);
    for (const table of [
      "waitlist_entries",
      "table_events",
      "reservation_events",
      "reservations",
    ]) {
      await lockClient.query(`DELETE FROM ${table} WHERE venue_id = $1`, [venueId]);
    }
    await lockClient.query("DELETE FROM tables WHERE venue_id = $1", [venueId]);
    await lockClient.query("DELETE FROM venues WHERE id = $1", [venueId]);
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("seats the next walk-in at a cleared table, and quotes no wait for it", async () => {
    await inVenue(async () => {
      const table = await newTable("T1");
      const first = await seat(table, "Ada");
      if (!first.success) throw new Error("expected Ada to be seated");
      expect((await seat(table, "Ben")).success).toBe(false);

      await clear(table);

      const waiting = await waitlistService.create({
        venueId,
        partySize: 2,
        guestName: "Cy",
        guestPhone: "+14155550100",
      });
      expect(waiting.estimatedWaitMinutes).toBe(0);
      const { data } = await reservationService.list({ page: 1, limit: 10, venueId });
      const ada = data.find((r) => r.id === first.reservation.id);
      // The booking itself is untouched: only the list says its party has gone.
      expect(ada).toMatchObject({ endTime: first.reservation.endTime, leftTableIds: [table] });

      expect((await seat(table, "Ben")).success).toBe(true);
    });
  });

  it("takes a clear by mistake back once the table is marked in use again", async () => {
    await inVenue(async () => {
      const table = await newTable("T2");
      const first = await seat(table, "Dee");
      if (!first.success) throw new Error("expected Dee to be seated");
      await clear(table);
      await tableService.updateStatus(table, "OCCUPIED");

      expect((await seat(table, "Eve")).success).toBe(false);
      const { data } = await reservationService.list({ page: 1, limit: 10, venueId });
      expect(data.find((r) => r.id === first.reservation.id)?.leftTableIds).toBeUndefined();
    });
  });

  it("puts a joined party back at the tables nobody else has sat at since (#15480)", async () => {
    await inVenue(async () => {
      const [main, joined, taken] = [
        await newTable("J1"),
        await newTable("J2"),
        await newTable("J3"),
      ];
      const tables = [main, joined, taken];
      const combination = await prisma.tableCombination.create({
        data: {
          venueId,
          name: "J1-3",
          minSeats: 2,
          maxSeats: 12,
          members: { create: tables.map((tableId) => ({ venueId, tableId })) },
        },
      });
      const start = new Date();
      const { id: partyId } = await prisma.reservation.create({
        data: {
          venueId,
          tableId: main,
          combinationId: combination.id,
          date: new Date(start.toISOString().slice(0, 10)),
          startTime: start,
          endTime: new Date(start.getTime() + 90 * 60_000),
          partySize: 10,
          guestName: "Mo",
          status: "CONFIRMED",
        },
      });
      const sat = (tableId: string, reservationId: string | null, minutesAgo: number) => ({
        venueId,
        tableId,
        fromStatus: "AVAILABLE" as const,
        toStatus: "OCCUPIED" as const,
        actorType: "staff",
        reservationId,
        createdAt: new Date(start.getTime() - minutesAgo * 60_000),
      });
      // An older sitting at each table, then the party, then someone else at the third.
      await prisma.tableEvent.createMany({
        data: [
          ...tables.map((id) => sat(id, null, 300)),
          ...tables.map((id) => sat(id, partyId, 60)),
          sat(taken, null, 10),
          // The clear by mistake: newer than the sitting, and not one itself.
          { ...sat(joined, null, 5), fromStatus: "OCCUPIED" as const, toStatus: "DIRTY" as const },
        ],
      });
      await prisma.table.updateMany({ where: { id: { in: tables } }, data: { status: "DIRTY" } });

      await tableService.updateStatus(main, "OCCUPIED", "user-1", null, partyId);

      const now = await prisma.table.findMany({ where: { id: { in: tables } } });
      expect(Object.fromEntries(now.map(({ id, status }) => [id, status]))).toEqual({
        [main]: "OCCUPIED",
        [joined]: "OCCUPIED",
        [taken]: "DIRTY",
      });
    });
  });

  it("seats nobody at a table in use without a booking, or not cleared yet (#14731)", async () => {
    await inVenue(async () => {
      const table = await newTable("T14731");
      const refusal = { success: false, refusal: { kind: "unavailable" } };
      await tableService.updateStatus(table, "OCCUPIED");
      expect(await seat(table, "Gus")).toMatchObject(refusal);
      await tableService.updateStatus(table, "DIRTY");
      expect(await seat(table, "Gus")).toMatchObject(refusal);
      expect(await prisma.reservation.count({ where: { venueId, tableId: table } })).toBe(0);
      expect((await prisma.table.findUnique({ where: { id: table } }))?.status).toBe("DIRTY");
    });
  });

  it("keeps a late guest's table theirs after a walk-in sat there and left", async () => {
    await inVenue(async () => {
      const table = await newTable("T3");
      const start = new Date(Date.now() - 10 * 60_000);
      await prisma.reservation.create({
        data: {
          venueId,
          tableId: table,
          date: new Date(start.toISOString().slice(0, 10)),
          startTime: start,
          endTime: new Date(start.getTime() + 90 * 60_000),
          partySize: 2,
          guestName: "Ivy",
          status: "CONFIRMED",
        },
      });
      await tableService.updateStatus(table, "OCCUPIED");
      await clear(table);

      expect((await seat(table, "Jo")).success).toBe(false);
    });
  });
});
