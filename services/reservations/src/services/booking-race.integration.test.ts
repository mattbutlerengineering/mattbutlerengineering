import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// `bookSlot` uses the service's Prisma singleton, whose pool defaults to 3 connections with a 5
// second wait; size it for the racers before it is imported. CI's Postgres allows 100.
vi.hoisted(() => vi.stubEnv("PRISMA_CONNECTION_LIMIT", "50"));

import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Prisma } from "../generated/prisma/index.js";
import { confirmHold } from "./confirm-hold.js";
import { db as serviceDb } from "./database.js";
import { acceptProposal, type AcceptDeps } from "./eventAccept.js";
import { holdService } from "./hold.js";
import { reservationService } from "./reservation.js";
import { runWithVenueContext } from "./venue-context-store.js";
import {
  bookingSlot,
  openRaceDb,
  race,
  removeVenue,
  seedBookableVenue,
  seedCombination,
  seedHold,
  seedProposal,
  type RaceDb,
  type SeededHold,
  type SeededVenue,
} from "../test/booking-race-helpers.js";

/**
 * Real-Postgres proof that racing guests cannot book one table twice (#15064): many confirms at
 * once through the production path (`confirmHold` -> `bookSlot`), as `app_reservations`.
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RACERS = 50;
const BLOCKED_TIMEOUT_MS = 3000;
const POLL_MS = 25;

describe.skipIf(!DATABASE_URL)("booking race (real Postgres)", () => {
  let db: RaceDb;
  const venueIds: string[] = [];

  beforeAll(async () => {
    db = await openRaceDb(DATABASE_URL!);
  });

  afterAll(async () => {
    for (const venueId of venueIds) await removeVenue(db, venueId);
    await serviceDb.shutdown();
    await db.close();
  });

  async function venue(tableCount: number): Promise<SeededVenue> {
    const seeded = await seedBookableVenue(db, tableCount);
    venueIds.push(seeded.venueId);
    return seeded;
  }

  const holdsFor = (count: number, venueId: string, tableId: string): Promise<SeededHold[]> =>
    race(count, () => seedHold(db, { venueId, tableId, slot: bookingSlot() }));

  /** Confirms one hold as its own guest would; a refusal is returned, a failure throws. */
  async function confirm({ venueId, holdId, sessionId }: SeededHold): Promise<string> {
    const result = await runWithVenueContext(venueId, () =>
      confirmHold({ venueId, holdId, sessionId, guestDetails: { guestName: "Racer" } })
    );
    return result.success ? "booked" : result.refusal.kind;
  }

  const confirmAll = (holds: readonly SeededHold[]) =>
    race(holds.length, (i) => confirm(holds[i]!));

  const tally = (outcomes: readonly string[]) =>
    outcomes.reduce<Record<string, number>>(
      (counts, outcome) => ({ ...counts, [outcome]: (counts[outcome] ?? 0) + 1 }),
      {}
    );

  const written = (venueId: string) =>
    db.inVenue(venueId, async (tx) => ({
      reservations: await tx.reservation.findMany({
        where: { venueId },
        select: { tableId: true },
      }),
      holds: await tx.reservationHold.count({ where: { venueId } }),
    }));

  it("gives one table to exactly one of 50 racers, and refuses the rest", async () => {
    const { venueId, tableIds } = await venue(1);
    const holds = await holdsFor(RACERS, venueId, tableIds[0]!);

    const outcomes = await confirmAll(holds);

    expect(tally(outcomes)).toEqual({ booked: 1, unavailable: RACERS - 1 });
    const after = await written(venueId);
    expect(after.reservations).toHaveLength(1);
    expect(after.holds).toBe(0);
  });

  it("does not count or block a racer booking a table in another venue", async () => {
    const crowded = await venue(1);
    const other = await venue(1);
    const crowd = await holdsFor(RACERS - 1, crowded.venueId, crowded.tableIds[0]!);
    const [neighbour] = await holdsFor(1, other.venueId, other.tableIds[0]!);

    const outcomes = await confirmAll([...crowd, neighbour!]);

    expect(outcomes.at(-1)).toBe("booked");
    expect(tally(outcomes.slice(0, -1))).toEqual({ booked: 1, unavailable: RACERS - 2 });
    expect((await written(crowded.venueId)).reservations).toHaveLength(1);
    expect((await written(other.venueId)).reservations).toHaveLength(1);
  });

  it("books each of two contested tables exactly once", async () => {
    const { venueId, tableIds } = await venue(2);
    const first = await holdsFor(RACERS / 2, venueId, tableIds[0]!);
    const second = await holdsFor(RACERS / 2, venueId, tableIds[1]!);

    const outcomes = await confirmAll([...first, ...second]);

    expect(tally(outcomes)).toEqual({ booked: 2, unavailable: RACERS - 2 });
    const { reservations } = await written(venueId);
    expect(reservations.map((r) => r.tableId).sort()).toEqual([...tableIds].sort());
  });

  it("answers a racer whose hold expired with hold_expired, not unavailable", async () => {
    const { venueId, tableIds } = await venue(1);
    const tableId = tableIds[0]!;
    const live = await holdsFor(9, venueId, tableId);
    const expired = await seedHold(db, {
      venueId,
      tableId,
      slot: bookingSlot(),
      expiresAt: new Date(Date.now() - 60_000),
    });

    const outcomes = await confirmAll([...live, expired]);

    expect(outcomes.at(-1)).toBe("hold_expired");
    expect(tally(outcomes.slice(0, -1))).toEqual({ booked: 1, unavailable: 8 });
    expect((await written(venueId)).holds).toBe(0);
  });

  it("lets exactly one of a combined-table booking and a single-table booking win", async () => {
    const { venueId, tableIds } = await venue(2);
    const combinationId = await seedCombination(db, venueId, tableIds);
    const slot = bookingSlot();
    const combined = await seedHold(db, {
      venueId,
      tableId: tableIds[0]!,
      combinationId,
      partySize: 6,
      slot,
    });
    const single = await seedHold(db, { venueId, tableId: tableIds[1]!, slot });

    const outcomes = await confirmAll([combined, single]);

    expect(tally(outcomes)).toEqual({ booked: 1, unavailable: 1 });
    expect((await written(venueId)).reservations).toHaveLength(1);
  });

  describe("a retried confirm (#15066)", () => {
    const publicConfirm = ({ venueId, holdId, sessionId }: SeededHold) =>
      runWithVenueContext(venueId, () =>
        confirmHold({
          venueId,
          holdId,
          sessionId,
          replayEarlierConfirm: true,
          guestDetails: { guestName: "Racer" },
        })
      );

    it("never books twice for two confirms of one hold in flight", async () => {
      const { venueId, tableIds } = await venue(1);
      const [hold] = await holdsFor(1, venueId, tableIds[0]!);

      const results = await race(2, () => publicConfirm(hold!));

      const ids = results.flatMap((r) => (r.success ? [r.reservation.id] : []));
      expect(ids.length).toBeGreaterThanOrEqual(1);
      expect(new Set(ids).size).toBe(1);
      expect((await written(venueId)).reservations).toHaveLength(1);
    });

    it("never answers one hold's confirm with another's booking in the same session (#15179)", async () => {
      const { venueId, tableIds } = await venue(2);
      const [first] = await holdsFor(1, venueId, tableIds[0]!);
      const [second] = await holdsFor(1, venueId, tableIds[1]!);
      const sessionId = first!.sessionId;
      const booked = await publicConfirm(first!);
      // The second hold was let go before its confirm arrived.
      const gone = { ...second!, sessionId, holdId: "hold-already-gone" };

      expect(booked.success).toBe(true);
      expect(await publicConfirm(first!)).toMatchObject({ success: true, replayed: true });
      expect(await publicConfirm(gone)).toMatchObject({
        success: false,
        refusal: { kind: "hold_not_found" },
      });
    });

    it("finds the booking by session in its own venue only", async () => {
      const { venueId, tableIds } = await venue(1);
      const other = await venue(1);
      const [hold] = await holdsFor(1, venueId, tableIds[0]!);
      const first = await publicConfirm(hold!);

      const retry = await publicConfirm(hold!);
      const elsewhere = await publicConfirm({ ...hold!, venueId: other.venueId });

      expect(first.success && retry.success && retry.replayed).toBe(true);
      expect(retry.success && first.success && retry.reservation.id === first.reservation.id).toBe(
        true
      );
      expect(elsewhere).toMatchObject({ success: false, refusal: { kind: "hold_not_found" } });
    });
  });

  describe("Big Table acceptance (#15065)", () => {
    // A zero-deposit proposal finalizes at once, so neither of these is ever called.
    const acceptDeps = { payments: {}, deposits: {} } as unknown as AcceptDeps;

    async function accept(token: string): Promise<string> {
      return (await acceptProposal(token, acceptDeps)).kind;
    }

    it("yields one winner against a guest confirm for one of its tables", async () => {
      const { venueId, tableIds } = await venue(2);
      const slot = bookingSlot();
      const token = await seedProposal(db, venueId, tableIds, slot);
      const guest = await seedHold(db, { venueId, tableId: tableIds[1]!, slot });

      const outcomes = await Promise.all([accept(token), confirm(guest)]);

      // The guest's live hold is what the acceptance sees, whichever of them runs first.
      expect(outcomes).toEqual(["conflict", "booked"]);
      expect((await written(venueId)).reservations).toEqual([{ tableId: tableIds[1] }]);
    });

    it("leaves no partial rows when a guest already holds one of three tables as booked", async () => {
      const { venueId, tableIds } = await venue(3);
      const slot = bookingSlot();
      const token = await seedProposal(db, venueId, tableIds, slot);
      const guest = await seedHold(db, { venueId, tableId: tableIds[2]!, slot });
      expect(await confirm(guest)).toBe("booked");

      expect(await accept(token)).toBe("conflict");

      expect((await written(venueId)).reservations).toEqual([{ tableId: tableIds[2] }]);
    });

    it("yields one winner against a staff booking, which holds nothing first", async () => {
      const { venueId, tableIds } = await venue(2);
      const slot = bookingSlot();
      const token = await seedProposal(db, venueId, tableIds, slot);
      const staffCreate = () =>
        runWithVenueContext(venueId, () =>
          reservationService.createWithConflictCheck({
            venueId,
            tableId: tableIds[0]!,
            date: slot.date.toISOString().slice(0, 10),
            startTime: slot.startTime.toISOString(),
            endTime: slot.endTime.toISOString(),
            partySize: 2,
          })
        );

      const [event, staff] = await Promise.all([accept(token), staffCreate()]);

      const { reservations } = await written(venueId);
      if (staff.success) {
        expect(event).toBe("conflict");
        expect(reservations).toHaveLength(1);
      } else {
        expect(event).toBe("accepted");
        expect(reservations).toHaveLength(tableIds.length);
      }
    });

    it("waits for a closure command holding the venue row, without deadlocking it", async () => {
      const { venueId, tableIds } = await venue(2);
      const token = await seedProposal(db, venueId, tableIds, bookingSlot());
      const closure = new pg.Client({ connectionString: DATABASE_URL! });
      await closure.connect();
      try {
        // The closure command's order: CAS the venue row, then lock a table to move a booking.
        await closure.query("BEGIN");
        await closure.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
        await closure.query(
          "UPDATE venues SET availability_version = availability_version + 1 WHERE id = $1",
          [venueId]
        );
        const acceptance = accept(token);
        await untilShareLockBlocked(closure);
        await closure.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [tableIds[0]]);
        await closure.query("COMMIT");

        expect(await acceptance).toBe("accepted");
      } finally {
        await closure.end();
      }
    });
  });

  describe("a pacing cap (#15068)", () => {
    const CAP = 6;
    type Cap = (tx: Prisma.TransactionClient, venueId: string) => Promise<unknown>;
    const venueCap: Cap = (tx, id) =>
      tx.venue.update({
        where: { id },
        data: { settings: { pacingRules: [{ maxCoversPerSlot: CAP, timeWindowMinutes: 30 }] } },
      });
    const serviceCap: Cap = (tx, venueId) =>
      tx.weeklyScheduleService.updateMany({
        where: { venueId },
        data: { rules: { version: 1, pacing: { covers: CAP, windowMinutes: 30 } } },
      });
    const dateCap: Cap = (tx, venueId) =>
      tx.dateException.create({
        data: {
          venueId,
          kind: "different_hours",
          startsOn: bookingSlot().date,
          endsOn: bookingSlot().date,
          pacingCap: CAP,
          createdBy: "test",
        },
      });

    const dateServiceCap: Cap = async (tx, venueId) => {
      const { id: venueServiceId } = await tx.venueService.findFirstOrThrow({ where: { venueId } });
      return tx.dateException.create({
        data: {
          venueId,
          kind: "different_hours",
          startsOn: bookingSlot().date,
          endsOn: bookingSlot().date,
          services: {
            version: 1,
            services: [
              {
                venueServiceId,
                opensAt: 1020,
                lastSeatingAt: 1260,
                closesAt: 1320,
                seating: { version: 1, interval: 15 },
                bookingTypes: ["online", "phone"],
                rules: { version: 1, pacing: { covers: CAP, windowMinutes: 30 } },
              },
            ],
          },
          createdBy: "test",
        },
      });
    };

    async function cappedVenue(tableCount: number, cap: Cap): Promise<SeededVenue> {
      const seeded = await venue(tableCount);
      await db.inVenue(seeded.venueId, (tx) => cap(tx, seeded.venueId));
      return seeded;
    }

    /** One guest starts booking a table for two, through the public path. */
    const startBooking = (venueId: string, tableId: string, daysLater = 0) =>
      runWithVenueContext(venueId, () => {
        const time = new Date(bookingSlot().startTime.getTime() + daysLater * 86_400_000);
        const [date] = time.toISOString().split("T") as [string];
        return holdService.create(
          { venueId, tableId, date, time: time.toISOString(), partySize: 2 },
          randomUUID()
        );
      });

    it.each([
      ["the venue", venueCap],
      ["the service", serviceCap],
      ["the date", dateCap],
      ["the date's own service", dateServiceCap],
    ])("set on %s holds when guests book different tables at once", async (_where, cap) => {
      const { venueId, tableIds } = await cappedVenue(10, cap);

      const results = await race(10, (i) => startBooking(venueId, tableIds[i]!));

      expect(results.filter((r) => r.success)).toHaveLength(CAP / 2);
    });

    it("makes only that venue's guests wait, and only for that date", async () => {
      const capped = await cappedVenue(2, venueCap);
      const elsewhere = await cappedVenue(1, venueCap);
      const uncapped = await venue(1);
      const first = new pg.Client({ connectionString: DATABASE_URL! });
      await first.connect();
      try {
        // Another guest's booking in flight, on the locks it takes.
        await first.query("BEGIN");
        for (const { venueId } of [capped, uncapped]) {
          await first.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
            venueId,
            bookingSlot().date.toISOString().slice(0, 10),
          ]);
        }

        let finished = false;
        const waiting = startBooking(capped.venueId, capped.tableIds[0]!).then((result) => {
          finished = true;
          return result;
        });
        await untilBlockedOn(first, "%pg_advisory_xact_lock%hashtext%");

        expect(await startBooking(capped.venueId, capped.tableIds[1]!, 1)).toMatchObject({
          success: true,
        });
        expect(await startBooking(elsewhere.venueId, elsewhere.tableIds[0]!)).toMatchObject({
          success: true,
        });
        expect(await startBooking(uncapped.venueId, uncapped.tableIds[0]!)).toMatchObject({
          success: true,
        });
        expect(finished).toBe(false);

        await first.query("COMMIT");
        expect(await waiting).toMatchObject({ success: true });
      } finally {
        await first.end();
      }
    });

    it("waits for a closure command that goes on to lock its table, without deadlocking", async () => {
      const { venueId, tableIds } = await cappedVenue(1, venueCap);
      const closure = new pg.Client({ connectionString: DATABASE_URL! });
      await closure.connect();
      try {
        await closure.query("BEGIN");
        await closure.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
        await closure.query(
          "UPDATE venues SET availability_version = availability_version + 1 WHERE id = $1",
          [venueId]
        );
        const booking = startBooking(venueId, tableIds[0]!);
        await untilBlockedOn(closure, "%FROM venues%FOR SHARE%");
        await closure.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [tableIds[0]]);
        await closure.query("COMMIT");

        expect(await booking).toMatchObject({ success: true });
      } finally {
        await closure.end();
      }
    });
  });

  /** Resolves once some backend is waiting on a venue share lock. */
  const untilShareLockBlocked = (observer: pg.Client) =>
    untilBlockedOn(observer, "%FROM venues%FOR SHARE%");

  /** Resolves once some backend is waiting on a lock in a statement like `query`. */
  async function untilBlockedOn(observer: pg.Client, query: string): Promise<void> {
    const deadline = Date.now() + BLOCKED_TIMEOUT_MS;
    while (Date.now() < deadline) {
      // pg_stat_activity is snapshotted once per transaction unless cleared.
      await observer.query("SELECT pg_stat_clear_snapshot()");
      const { rowCount } = await observer.query(
        `SELECT 1 FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query LIKE $1`,
        [query]
      );
      if (rowCount) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error(`nothing waited on ${query}`);
  }
});
