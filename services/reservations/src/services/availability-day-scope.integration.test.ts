import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import type { WeeklyScheduleService } from "@mbe/types";
import { PrismaClient } from "../generated/prisma/index.js";
import type { ConfigDiffV2 } from "./availability-config-plan-v2.js";
import { writeConfigDiffV2 } from "./availability-config-rows-v2.js";
import { readStoredConfigV2 } from "./availability-snapshot-v2.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { withVenueScopedQueries } from "./venue-scoped-prisma.js";

/**
 * Forward-path proof for V2 weekly schedule services on a real Postgres:
 * a row written with rules omitted reads cleanly, and a varied week written
 * through `writeConfigDiffV2` reads back identically.
 *
 * Skips when `DATABASE_URL` is unset; run it against a freshly migrated
 * Docker Postgres. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("V2 weekly schedule service rows (real Postgres)", () => {
  const venueId = `day-scope-it-${randomUUID()}`;
  const defaultRowId = randomUUID();
  const weeklyScheduleId = randomUUID();
  const serviceId = randomUUID();

  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;
  let scoped: PrismaClient;

  function inVenue<T>(work: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      return work(tx as unknown as PrismaClient);
    });
  }

  const read = () => runWithVenueContext(venueId, () => readStoredConfigV2(scoped, venueId));

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    pool = new pg.Pool({ connectionString: DATABASE_URL! });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
    scoped = withVenueScopedQueries(client);

    await inVenue(async (tx) => {
      await tx.venue.create({
        data: { id: venueId, name: "Day Scope IT", slug: venueId, ianaTimezone: "UTC" },
      });
      await tx.weeklySchedule.create({
        data: { id: weeklyScheduleId, venueId, name: "Regular", isDefault: true },
      });
      await tx.venueService.create({ data: { id: serviceId, venueId, name: "Dinner" } });
      await tx.weeklyScheduleService.create({
        data: {
          id: defaultRowId,
          venueId,
          weeklyScheduleId,
          venueServiceId: serviceId,
          weekday: 1,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      });
    });
  });

  afterAll(async () => {
    await inVenue(async (tx) => {
      await tx.weeklyScheduleService.deleteMany({ where: { venueId } });
      await tx.weeklySchedule.deleteMany({ where: { venueId } });
      await tx.venueService.deleteMany({ where: { venueId } });
      await tx.venue.deleteMany({ where: { id: venueId } });
    });
    await client.$disconnect();
    await pool.end();
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("reads a row inserted without rules cleanly", async () => {
    const { config, warnings } = await read();
    expect(warnings).toEqual([]);
    expect(config.weeklyScheduleServices).toEqual([
      expect.objectContaining({
        id: defaultRowId,
        weeklyScheduleId,
        venueServiceId: serviceId,
        weekday: 1,
      }),
    ]);
  });

  it("writes a varied week through the V2 store and reads it back identically", async () => {
    const brunchId = randomUUID();
    const brunchScheduleId = randomUUID();
    const brunchWeekdayRow: WeeklyScheduleService = {
      id: randomUUID(),
      weeklyScheduleId: brunchScheduleId,
      venueServiceId: brunchId,
      weekday: 5,
      opensAt: 660,
      lastSeatingAt: 900,
      closesAt: 960,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
    };
    const diff: ConfigDiffV2 = {
      create: {
        venueServices: [{ id: brunchId, name: "Brunch", position: 1, archivedAt: null }],
        weeklySchedules: [
          {
            id: brunchScheduleId,
            name: "Varied week",
            isDefault: false,
            archivedAt: null,
          },
        ],
        weeklyScheduleServices: [brunchWeekdayRow],
        dateExceptions: [],
        availabilityBlocks: [],
      },
      update: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [],
      },
      remove: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [],
      },
    };
    await inVenue((tx) =>
      writeConfigDiffV2(tx, venueId, diff, { actorId: "day-scope-it", now: new Date() })
    );

    const { config, warnings } = await read();
    expect(warnings).toEqual([]);
    const back = config.weeklyScheduleServices.find((r) => r.id === brunchWeekdayRow.id);
    expect(back).toEqual(brunchWeekdayRow);
  });
});
