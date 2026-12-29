import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { guestService } from "./guest.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof that guests sharing a name each appear on exactly one page (#14522).
 * Postgres orders ties differently per LIMIT/OFFSET, which no mock shows.
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;
const GUESTS = 120;
const PAGE = 20;

describe.skipIf(!DATABASE_URL)("guest book pages with repeated names (real Postgres)", () => {
  const venueId = `page-it-${randomUUID()}`;
  let lockClient: pg.Client;

  function seed<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      return work(tx);
    });
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    const names = Array.from({ length: GUESTS }, (_, i) => ["Alex Kim", "John Smith"][i % 2]!);
    await seed(async (tx) => {
      await tx.venue.create({
        data: { id: venueId, name: "Paging IT", slug: venueId, ianaTimezone: "UTC" },
      });
      await tx.guest.createMany({ data: names.map((name) => ({ venueId, name })) });
    });
  });

  afterAll(async () => {
    try {
      await seed(async (tx) => {
        await tx.guest.deleteMany({ where: { venueId } });
        await tx.venue.deleteMany({ where: { id: venueId } });
      });
    } finally {
      await prisma.$disconnect();
      await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
      await lockClient.end();
    }
  });

  it("shows every guest exactly once", async () => {
    const ids = await runWithVenueContext(venueId, async () => {
      const seen: string[] = [];
      for (let page = 1; page <= GUESTS / PAGE; page += 1) {
        const { data } = await guestService.list(venueId, page, PAGE);
        seen.push(...data.map((guest) => guest.id));
      }
      return seen;
    });
    expect(ids).toHaveLength(GUESTS);
    expect(new Set(ids).size).toBe(GUESTS);
  });
});
