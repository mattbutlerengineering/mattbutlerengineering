import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/index.js";

/**
 * Real-Postgres proof for ADR-041 Stage 7 (#12841): `closure_outcomes` enforces
 * an XOR owner CHECK (`date_exception_id` vs `availability_block_id`) and
 * partial unique indexes per owner kind, and the legacy `date_rule_id` column
 * and V1 availability tables are gone.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("closure_outcomes XOR owner constraint (real Postgres)", () => {
  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;
  const venueIds: string[] = [];

  async function seedWorld() {
    const venueId = `xor-it-${randomUUID()}`;
    venueIds.push(venueId);
    const exceptionId = `ex-${randomUUID()}`;
    const blockId = `bl-${randomUUID()}`;
    const reservationId = `res-${randomUUID()}`;
    const reservation2Id = `res-${randomUUID()}`;

    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.venue.create({
        data: {
          id: venueId,
          name: "XOR Test Venue",
          slug: venueId,
          ianaTimezone: "UTC",
        },
      });
      await tx.dateException.create({
        data: {
          id: exceptionId,
          venueId,
          kind: "closed",
          startsOn: new Date("2026-12-25T00:00:00.000Z"),
          endsOn: new Date("2026-12-25T00:00:00.000Z"),
          createdBy: "auth0|test",
        },
      });
      await tx.availabilityBlock.create({
        data: {
          id: blockId,
          venueId,
          targetKind: "venue",
          startsOn: new Date("2026-12-26T00:00:00.000Z"),
          endsOn: new Date("2026-12-26T00:00:00.000Z"),
          createdBy: "auth0|test",
        },
      });
      const table = await tx.table.create({
        data: { venueId, name: "T1", capacity: 4 },
      });
      await tx.reservation.create({
        data: {
          id: reservationId,
          venueId,
          tableId: table.id,
          guestName: "Guest One",
          guestEmail: `${reservationId}@example.com`,
          partySize: 2,
          date: new Date("2026-12-25T00:00:00.000Z"),
          startTime: new Date("2026-12-25T19:00:00.000Z"),
          endTime: new Date("2026-12-25T21:00:00.000Z"),
          status: "CONFIRMED",
        },
      });
      await tx.reservation.create({
        data: {
          id: reservation2Id,
          venueId,
          tableId: table.id,
          guestName: "Guest Two",
          guestEmail: `${reservation2Id}@example.com`,
          partySize: 2,
          date: new Date("2026-12-26T00:00:00.000Z"),
          startTime: new Date("2026-12-26T19:00:00.000Z"),
          endTime: new Date("2026-12-26T21:00:00.000Z"),
          status: "CONFIRMED",
        },
      });
    });

    return { venueId, exceptionId, blockId, reservationId, reservation2Id };
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    pool = new pg.Pool({ connectionString: DATABASE_URL });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
  });

  afterAll(async () => {
    for (const venueId of venueIds) {
      await client.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
        await tx.closureOutcome.deleteMany({ where: { venueId } });
        await tx.dateException.deleteMany({ where: { venueId } });
        await tx.availabilityBlock.deleteMany({ where: { venueId } });
        await tx.reservation.deleteMany({ where: { venueId } });
        await tx.table.deleteMany({ where: { venueId } });
        await tx.venue.deleteMany({ where: { id: venueId } });
      });
    }
    await client.$disconnect();
    await pool.end();
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("rejects rows where both date_exception_id and availability_block_id are NULL", async () => {
    const { venueId, reservationId } = await seedWorld();
    const pgClient = await pool.connect();
    try {
      await pgClient.query("BEGIN");
      await pgClient.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      await expect(
        pgClient.query(
          `INSERT INTO "closure_outcomes" ("id", "venue_id", "date_exception_id", "availability_block_id", "reservation_id", "action", "updated_at")
           VALUES ($1, $2, NULL, NULL, $3, 'keep_silent', now())`,
          [`co-${randomUUID()}`, venueId, reservationId]
        )
      ).rejects.toMatchObject({ code: "23514" });
      await pgClient.query("ROLLBACK");
    } finally {
      pgClient.release();
    }
  });

  it("rejects rows where both date_exception_id and availability_block_id are non-NULL", async () => {
    const { venueId, exceptionId, blockId, reservationId } = await seedWorld();
    const pgClient = await pool.connect();
    try {
      await pgClient.query("BEGIN");
      await pgClient.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      await expect(
        pgClient.query(
          `INSERT INTO "closure_outcomes" ("id", "venue_id", "date_exception_id", "availability_block_id", "reservation_id", "action", "updated_at")
           VALUES ($1, $2, $3, $4, $5, 'keep_silent', now())`,
          [`co-${randomUUID()}`, venueId, exceptionId, blockId, reservationId]
        )
      ).rejects.toMatchObject({ code: "23514" });
      await pgClient.query("ROLLBACK");
    } finally {
      pgClient.release();
    }
  });

  it("accepts a row with only date_exception_id and rejects duplicate (date_exception_id, reservation_id)", async () => {
    const { venueId, exceptionId, reservationId } = await seedWorld();
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.closureOutcome.create({
        data: {
          venueId,
          dateExceptionId: exceptionId,
          reservationId,
          action: "keep_silent",
        },
      });
    });

    const pgClient = await pool.connect();
    try {
      await pgClient.query("BEGIN");
      await pgClient.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      await expect(
        pgClient.query(
          `INSERT INTO "closure_outcomes" ("id", "venue_id", "date_exception_id", "availability_block_id", "reservation_id", "action", "updated_at")
           VALUES ($1, $2, $3, NULL, $4, 'keep_silent', now())`,
          [`co-${randomUUID()}`, venueId, exceptionId, reservationId]
        )
      ).rejects.toMatchObject({ code: "23505" });
      await pgClient.query("ROLLBACK");
    } finally {
      pgClient.release();
    }
  });

  it("accepts a row with only availability_block_id and rejects duplicate (availability_block_id, reservation_id)", async () => {
    const { venueId, blockId, reservation2Id } = await seedWorld();
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.closureOutcome.create({
        data: {
          venueId,
          availabilityBlockId: blockId,
          reservationId: reservation2Id,
          action: "keep_silent",
        },
      });
    });

    const pgClient = await pool.connect();
    try {
      await pgClient.query("BEGIN");
      await pgClient.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      await expect(
        pgClient.query(
          `INSERT INTO "closure_outcomes" ("id", "venue_id", "date_exception_id", "availability_block_id", "reservation_id", "action", "updated_at")
           VALUES ($1, $2, NULL, $3, $4, 'keep_silent', now())`,
          [`co-${randomUUID()}`, venueId, blockId, reservation2Id]
        )
      ).rejects.toMatchObject({ code: "23505" });
      await pgClient.query("ROLLBACK");
    } finally {
      pgClient.release();
    }
  });
});
