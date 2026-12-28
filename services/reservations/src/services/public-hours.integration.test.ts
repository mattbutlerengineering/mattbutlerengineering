import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/index.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { venueService } from "./venue.js";

/**
 * Real-Postgres proof for #14494: the public reads find a dated change under row security, where a
 * read outside the venue's context would find no rows and quietly keep the old hours.
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;
const STORED = { friday: { open: "18:00", close: "23:00" } };

describe.skipIf(!DATABASE_URL)("public opening hours (real Postgres)", () => {
  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;

  /** A venue whose Friday dinner moves from 6 PM to 5 PM on `startsOn`, then to 4 PM on `nextOn`. */
  async function venueChangingOn(
    startsOn: string,
    endsOn: string | null = null,
    nextOn?: string,
    hasDefault = true
  ): Promise<string> {
    const venueId = `public-hours-it-${randomUUID()}`;
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.venue.create({
        data: {
          id: venueId,
          name: "Public hours IT",
          slug: venueId,
          ianaTimezone: "UTC",
          operatingHours: STORED,
        },
      });
      const service = await tx.venueService.create({ data: { venueId, name: "Dinner" } });
      const scheduleOf = async (name: string, isDefault: boolean, opensAt: number) => {
        const { id } = await tx.weeklySchedule.create({ data: { venueId, name, isDefault } });
        await tx.weeklyScheduleService.create({
          data: {
            venueId,
            weeklyScheduleId: id,
            venueServiceId: service.id,
            weekday: 5,
            opensAt,
            lastSeatingAt: 1260,
            closesAt: 1380,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online"],
          },
        });
        return id;
      };
      if (hasDefault) await scheduleOf("Regular", true, 1080);
      await tx.dateException.create({
        data: {
          venueId,
          kind: "use_schedule",
          startsOn: new Date(startsOn),
          endsOn: endsOn ? new Date(endsOn) : null,
          scheduleId: await scheduleOf("Next", false, 1020),
          createdBy: "it",
        },
      });
      if (nextOn) {
        await tx.dateException.create({
          data: {
            venueId,
            kind: "use_schedule",
            startsOn: new Date(nextOn),
            scheduleId: await scheduleOf("After next", false, 960),
            createdBy: "it",
          },
        });
      }
    });
    return venueId;
  }

  const fridayOf = async (slug: string) => {
    // The venue's id is its slug here; the public routes set the same context.
    const [config, venue] = await runWithVenueContext(slug, () =>
      Promise.all([venueService.getPublicConfigBySlug(slug), venueService.getPublicBySlug(slug)])
    );
    return [config?.operatingHours?.friday, venue?.operatingHours?.friday];
  };

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    pool = new pg.Pool({ connectionString: DATABASE_URL! });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
  });

  afterAll(async () => {
    await lockClient?.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient?.end();
    await client?.$disconnect();
    await pool?.end();
  });

  it("gives the new hours once a dated change has started", async () => {
    const now = { open: "17:00", close: "23:00" };
    expect(await fridayOf(await venueChangingOn("2026-01-01"))).toEqual([now, now]);
  });

  it("still gives them once the change after that is scheduled", async () => {
    const now = { open: "17:00", close: "23:00" };
    expect(await fridayOf(await venueChangingOn("2026-01-01", "2998-12-31", "2999-01-01"))).toEqual(
      [now, now]
    );
  });

  it("keeps the regular hours before the change starts, and through a season", async () => {
    expect(await fridayOf(await venueChangingOn("2999-01-01"))).toEqual([
      STORED.friday,
      STORED.friday,
    ]);
    expect(await fridayOf(await venueChangingOn("2026-01-01", "2999-01-01"))).toEqual([
      STORED.friday,
      STORED.friday,
    ]);
  });

  it("keeps the stored hours through a season when they were never moved into schedules", async () => {
    const slug = await venueChangingOn("2026-01-01", "2999-01-01", undefined, false);
    expect(await fridayOf(slug)).toEqual([STORED.friday, STORED.friday]);
  });
});
