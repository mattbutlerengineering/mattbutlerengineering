import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./database.js";
import type { DepositService } from "./deposit.js";
import { reservationService } from "./reservation.js";
import { cancelReservationWithDeposit } from "./reservation-cancellation.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof (#14343) that a Big Table event's deposit outlives the cancel of one of its
 * tables, whichever table carries it, and is resolved once when the last one goes.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("cancelling the tables of one event (real Postgres)", () => {
  const venueId = `event-cancel-it-${randomUUID()}`;
  const eventId = `evt_${randomUUID()}`;
  const start = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const refundCaptured = vi.fn(async () => ({ refundedCents: 20_000 }));
  const deposits = {
    getByReservationId: (reservationId: string) =>
      prisma.deposit.findUnique({ where: { reservationId } }),
    verifyCaptureCompleted: vi.fn(),
    refundCaptured,
  } as unknown as DepositService;
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } as unknown as FastifyBaseLogger;
  let lockClient: pg.Client;
  let ids: string[];

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  const clear = async () => {
    await prisma.deposit.deleteMany({ where: { reservation: { venueId } } });
    await prisma.reservation.deleteMany({ where: { venueId } });
    await prisma.table.deleteMany({ where: { venueId } });
  };

  async function book(tables: number, event: string | null = eventId): Promise<string[]> {
    const made: string[] = [];
    for (let i = 0; i < tables; i += 1) {
      const table = await prisma.table.create({
        data: { venueId, name: `T${i + 1}`, capacity: 8 },
      });
      const row = await prisma.reservation.create({
        data: {
          venueId,
          tableId: table.id,
          eventId: event,
          date: new Date(start.toISOString().slice(0, 10)),
          startTime: start,
          endTime: end,
          partySize: 8,
          status: "CONFIRMED",
          guestName: "Ana Ruiz",
          guestEmail: "ana@example.com",
        },
      });
      made.push(row.id);
    }
    await prisma.deposit.create({
      data: { reservationId: made[0]!, amountCents: 20_000, status: "applied" },
    });
    return made;
  }

  const cancel = (id: string) =>
    inVenue(async () =>
      cancelReservationWithDeposit(
        (await reservationService.getById(id))!,
        "",
        { logger, deposits },
        { initiator: "staff" }
      )
    );
  const depositOwner = () =>
    inVenue(
      async () =>
        (await prisma.deposit.findFirstOrThrow({ where: { reservation: { venueId } } }))
          .reservationId
    );

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(() =>
      prisma.venue.create({
        data: { id: venueId, name: "Event IT", slug: venueId, ianaTimezone: "UTC" },
      })
    );
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    await inVenue(async () => {
      await clear();
      ids = await book(3);
    });
  });

  afterAll(async () => {
    await inVenue(async () => {
      await clear();
      await prisma.venue.delete({ where: { id: venueId } });
    });
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("keeps the deposit with the event when the table that carries it is cancelled", async () => {
    const result = await cancel(ids[0]!);

    expect(result).toMatchObject({
      success: true,
      reservation: { status: "CANCELLED" },
      eventContinues: true,
    });
    expect(refundCaptured).not.toHaveBeenCalled();
    expect(ids.slice(1)).toContain(await depositOwner());
  });

  it("refunds once, on the last table", async () => {
    await cancel(ids[0]!);
    await cancel(ids[1]!);
    expect(refundCaptured).not.toHaveBeenCalled();

    const last = await cancel(ids[2]!);

    expect(last).toMatchObject({ success: true });
    expect(last).not.toHaveProperty("eventContinues");
    expect(refundCaptured).toHaveBeenCalledTimes(1);
  });

  it("does not refund a party that already came when their spare table is cancelled", async () => {
    await inVenue(() =>
      prisma.reservation.updateMany({
        where: { id: { in: ids.slice(1) } },
        data: { status: "COMPLETED" },
      })
    );

    expect(await cancel(ids[0]!)).toMatchObject({ success: true, eventContinues: true });
    expect(refundCaptured).not.toHaveBeenCalled();
  });

  it("refunds once when every table is cancelled at the same moment", async () => {
    const results = await Promise.all(ids.map(cancel));

    expect(results.every((r) => r.success)).toBe(true);
    expect(results.filter((r) => r.success && !r.eventContinues)).toHaveLength(1);
    expect(refundCaptured).toHaveBeenCalledTimes(1);
  });

  it("lets one of two cancels of the same table win", async () => {
    const results = await Promise.all([cancel(ids[1]!), cancel(ids[1]!)]);

    expect(results.map((r) => r.success).sort()).toEqual([false, true]);
    expect(results.find((r) => !r.success)).toMatchObject({ status: 409 });
    expect(refundCaptured).not.toHaveBeenCalled();
  });

  it("logs who cancelled the table", async () => {
    await cancel(ids[1]!);

    const events = await inVenue(() =>
      prisma.reservationEvent.findMany({ where: { reservationId: ids[1]! } })
    );
    expect(events.map((e) => e.kind)).toEqual(["cancelled"]);
  });

  it("refunds an ordinary booking as before", async () => {
    await inVenue(async () => {
      await clear();
      ids = await book(1, null);
    });

    expect(await cancel(ids[0]!)).toMatchObject({ success: true });
    expect(refundCaptured).toHaveBeenCalledTimes(1);
  });
});
