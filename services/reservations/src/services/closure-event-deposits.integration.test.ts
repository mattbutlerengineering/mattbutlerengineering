import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/index.js";
import { createClosureV2 } from "./closure-command.js";
import { keepEventDeposits } from "./closure-event-deposits.js";
import { getClosureImpactV2 } from "./closure-impact-v2.js";

/**
 * Real-Postgres proof for #14701: closing some tables of a Big Table event keeps its deposit with
 * a table that stays, and closing all of them refunds it once.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;
const NOW = new Date("2026-11-01T12:00:00Z");
const manager = { actorId: "auth0|mgr", actorName: "Mgr", isManager: true };

describe.skipIf(!DATABASE_URL)("closing an event's tables (real Postgres)", () => {
  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;
  let tableId: string;
  let version = 4;
  const venueId = `closure-event-it-${randomUUID()}`;

  function inVenue<T>(work: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      return work(tx as unknown as PrismaClient);
    });
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    pool = new pg.Pool({ connectionString: DATABASE_URL!, max: 10 });
    client = new PrismaClient({
      adapter: new PrismaPg(pool),
      transactionOptions: { timeout: 30_000, maxWait: 30_000 },
    });
    await inVenue(async (tx) => {
      await tx.venue.create({
        data: {
          id: venueId,
          name: "Closure event IT",
          slug: venueId,
          ianaTimezone: "UTC",
          availabilityVersion: 4,
        },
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
      const table = await tx.table.create({ data: { name: "T1", capacity: 4, venueId } });
      tableId = table.id;
    });
  });

  afterAll(async () => {
    await lockClient?.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient?.end();
    await client?.$disconnect();
    await pool?.end();
  });

  /** One event table per date; the first carries the event's deposit. */
  async function book(dates: string[]): Promise<string[]> {
    const eventId = `evt_${randomUUID()}`;
    return inVenue(async (tx) => {
      const ids: string[] = [];
      for (const [i, date] of dates.entries()) {
        const start = new Date(Date.parse(`${date}T18:00:00Z`) + i * 60 * 60_000);
        const { id } = await tx.reservation.create({
          data: {
            venueId,
            tableId,
            eventId,
            date: new Date(`${date}T00:00:00Z`),
            startTime: start,
            endTime: new Date(start.getTime() + 60 * 60_000),
            partySize: 2,
            status: "CONFIRMED",
            guestName: "Event",
            guestEmail: "event@example.com",
          },
        });
        ids.push(id);
      }
      await tx.deposit.create({
        data: {
          reservationId: ids[0]!,
          amountCents: 50_000,
          currency: "usd",
          status: "applied",
          stripePaymentIntentId: `pi_${eventId}`,
        },
      });
      return ids;
    });
  }

  const targetOn = (date: string) => ({
    kind: "exception" as const,
    exception: {
      id: `rule-${randomUUID()}`,
      kind: "closed" as const,
      source: "manual" as const,
      startsOn: date,
      endsOn: date,
    },
  });

  async function close(date: string) {
    const target = targetOn(date);
    const closed = await createClosureV2(
      {
        venueId,
        caller: manager,
        body: {
          expectedVersion: version++,
          target,
          decisions: [{ groupKey: `${date}:closed`, action: "cancel" }],
        } as never,
        idempotencyKey: `k-${target.exception.id}`,
        now: NOW,
      },
      client
    );
    expect(closed).toMatchObject({ kind: "saved" });
  }

  /** How many deposits the preview says closing `date` would give back. */
  async function previewDeposits(date: string): Promise<number> {
    const preview = await getClosureImpactV2(venueId, targetOn(date), NOW, client);
    if (preview.kind !== "ok") throw new Error(preview.kind);
    return preview.impact.depositsHeld;
  }

  const outcomes = (ids: string[]) =>
    inVenue((tx) =>
      tx.closureOutcome.findMany({
        where: { venueId, reservationId: { in: ids } },
        select: { reservationId: true, refund: true, refundCents: true },
      })
    );
  const depositOwner = (ids: string[]) =>
    inVenue(async (tx) => {
      const deposit = await tx.deposit.findFirst({ where: { reservationId: { in: ids } } });
      return deposit?.reservationId;
    });

  it("moves the deposit to a table that stays, and refunds nothing", async () => {
    const ids = await book(["2026-12-20", "2026-12-21"]);

    expect(await previewDeposits("2026-12-20")).toBe(0);
    await close("2026-12-20");

    expect(await outcomes(ids)).toEqual([
      { reservationId: ids[0], refund: "none", refundCents: null },
    ]);
    expect(await depositOwner(ids)).toBe(ids[1]);
  });

  it("refunds once when every table goes", async () => {
    const ids = await book(["2026-12-22", "2026-12-22"]);

    expect(await previewDeposits("2026-12-22")).toBe(1);
    await close("2026-12-22");

    const rows = await outcomes(ids);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.refund === "pending")).toEqual([
      { reservationId: ids[0], refund: "pending", refundCents: 50_000 },
    ]);
  });

  it("settles a deposit that reached a closing table after the closure read the bookings", async () => {
    const ids = await book(["2026-12-23", "2026-12-24"]);

    // The plan was made while the other table held the deposit; that table has since been cancelled.
    const planned = [
      { venueId, reservationId: ids[1]!, action: "cancel", refund: "none" },
    ] as const;
    const settled = await inVenue(async (tx) => {
      await tx.reservation.update({ where: { id: ids[0]! }, data: { status: "CANCELLED" } });
      await tx.deposit.updateMany({
        where: { reservationId: ids[0]! },
        data: { reservationId: ids[1]! },
      });
      return keepEventDeposits(tx, venueId, [...planned]);
    });

    expect(settled).toEqual([{ ...planned[0], refund: "pending", refundCents: 50_000 }]);
  });
});
