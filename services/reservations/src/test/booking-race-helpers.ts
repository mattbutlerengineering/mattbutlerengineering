/**
 * Seeding and racing helpers for the real-Postgres booking race suites (#15064).
 *
 * Seeding goes through a client the caller owns, with `app.venue_id` set, so it works for the
 * owner role under FORCE ROW LEVEL SECURITY. The bookings under test go through the service's own
 * `prisma`, which runs as `app_reservations`.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../generated/prisma/index.js";
import { hashProposalToken } from "../services/public-proposal.js";

/** Shared with every other real-Postgres suite so none sees another's FORCE window. */
const RLS_SUITE_LOCK_KEY = 5369;
const DAYS_AHEAD = 7;
const SERVICE_HOUR_UTC = 18;
const BOOKING_MINUTES = 90;
const HOLD_MINUTES = 30;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

export interface RaceDb {
  client: PrismaClient;
  /** Runs `work` in one transaction scoped to `venueId`. */
  inVenue<T>(venueId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  /** Releases the suite lock and closes every connection this helper opened. */
  close(): Promise<void>;
}

/** Takes the suite lock, then opens the seeding client. */
export async function openRaceDb(databaseUrl: string): Promise<RaceDb> {
  const lockClient = new pg.Client({ connectionString: databaseUrl });
  await lockClient.connect();
  await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  const client = new PrismaClient({ adapter: new PrismaPg(pool) });
  return {
    client,
    inVenue: (venueId, work) =>
      client.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
        return work(tx);
      }),
    async close() {
      await client.$disconnect();
      await pool.end();
      await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
      await lockClient.end();
    },
  };
}

export interface BookingSlot {
  date: Date;
  startTime: Date;
  endTime: Date;
}

/** A dinner slot a week out, inside the seeded venue's hours and booking window. */
export function bookingSlot(now: Date = new Date()): BookingSlot {
  const day = new Date(now.getTime() + DAYS_AHEAD * MS_PER_DAY).toISOString().slice(0, 10);
  const date = new Date(`${day}T00:00:00Z`);
  const startTime = new Date(date.getTime() + SERVICE_HOUR_UTC * 60 * MS_PER_MINUTE);
  return {
    date,
    startTime,
    endTime: new Date(startTime.getTime() + BOOKING_MINUTES * MS_PER_MINUTE),
  };
}

export interface SeededVenue {
  venueId: string;
  tableIds: string[];
}

/** A UTC venue open every day for online and phone booking, with `tableCount` 8-seat tables. */
export async function seedBookableVenue(db: RaceDb, tableCount: number): Promise<SeededVenue> {
  const venueId = `race-it-${randomUUID()}`;
  const tableIds = await db.inVenue(venueId, async (tx) => {
    await tx.venue.create({
      data: { id: venueId, name: "Race IT", slug: venueId, ianaTimezone: "UTC" },
    });
    const ids: string[] = [];
    for (let i = 0; i < tableCount; i += 1) {
      const table = await tx.table.create({
        data: { venueId, name: `T${i + 1}`, capacity: 8, minCovers: 1 },
      });
      ids.push(table.id);
    }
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
    return ids;
  });
  return { venueId, tableIds };
}

/** A combination of `tableIds` seating 2 to 16. */
export function seedCombination(
  db: RaceDb,
  venueId: string,
  tableIds: readonly string[]
): Promise<string> {
  return db.inVenue(venueId, async (tx) => {
    const combination = await tx.tableCombination.create({
      data: { venueId, name: `Combo ${randomUUID().slice(0, 6)}`, minSeats: 2, maxSeats: 16 },
    });
    await tx.tableCombinationMember.createMany({
      data: tableIds.map((tableId) => ({ venueId, combinationId: combination.id, tableId })),
    });
    return combination.id;
  });
}

export interface SeededHold {
  venueId: string;
  holdId: string;
  sessionId: string;
}

export interface HoldSeed {
  venueId: string;
  tableId: string;
  slot: BookingSlot;
  combinationId?: string;
  partySize?: number;
  expiresAt?: Date;
}

/** A hold written straight to the table, so many can cover one slot (the hold route would refuse). */
export function seedHold(db: RaceDb, seed: HoldSeed): Promise<SeededHold> {
  const sessionId = randomUUID();
  const { venueId, slot } = seed;
  return db.inVenue(venueId, async (tx) => {
    const hold = await tx.reservationHold.create({
      data: {
        venueId,
        tableId: seed.tableId,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        partySize: seed.partySize ?? 2,
        sessionId,
        expiresAt: seed.expiresAt ?? new Date(Date.now() + HOLD_MINUTES * MS_PER_MINUTE),
        ...(seed.combinationId ? { combinationId: seed.combinationId } : {}),
      },
    });
    return { venueId, holdId: hold.id, sessionId };
  });
}

/** A sent, deposit-free Big Table proposal for `tableIds` at `slot`; returns its link token. */
export async function seedProposal(
  db: RaceDb,
  venueId: string,
  tableIds: readonly string[],
  slot: BookingSlot
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.inVenue(venueId, async (tx) => {
    const request = await tx.eventRequest.create({
      data: {
        venueId,
        guestName: "Big Table",
        guestEmail: "big.table@example.com",
        partySize: tableIds.length * 4,
        requestedDate: slot.date,
        startTime: slot.startTime.toISOString().slice(11, 16),
        endTime: slot.endTime.toISOString().slice(11, 16),
      },
    });
    await tx.eventProposal.create({
      data: {
        venueId,
        requestId: request.id,
        arrangement: { tableIds: [...tableIds] },
        seatCount: tableIds.length * 8,
        tokenHash: hashProposalToken(token),
        expiresAt: slot.startTime,
        status: "SENT",
      },
    });
  });
  return token;
}

/** Deletes everything a race wrote for one venue, then the venue. */
export async function removeVenue(db: RaceDb, venueId: string): Promise<void> {
  const where = { venueId };
  await db.inVenue(venueId, async (tx) => {
    await tx.eventProposal.deleteMany({ where });
    await tx.eventRequest.deleteMany({ where });
    // Raw so the reservation event-log guard does not read a teardown as an unrecorded mutation.
    await tx.$executeRaw`DELETE FROM reservations WHERE venue_id = ${venueId}`;
    await tx.reservationHold.deleteMany({ where });
    await tx.tableCombination.deleteMany({ where });
    await tx.weeklyScheduleService.deleteMany({ where });
    await tx.weeklySchedule.deleteMany({ where });
    await tx.venueService.deleteMany({ where });
    await tx.table.deleteMany({ where });
    await tx.venue.deleteMany({ where: { id: venueId } });
  });
}

/** Starts `n` calls in the same tick and waits for all of them; any throw rejects the race. */
export function race<T>(n: number, fn: (index: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: n }, (_, index) => fn(index)));
}
