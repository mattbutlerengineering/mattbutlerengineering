import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/index.js";
import { availabilityService } from "./availability.js";
import { bookingStay } from "./availability-check.js";
import { holdService } from "./hold.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * A service's own turn times set how long an online booking lasts, not only which times are
 * offered (#14742). Venue-wide a party of 2 takes 75 minutes, at dinner 150.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("hold length by service (real Postgres)", () => {
  const venueId = `turn-time-it-${randomUUID()}`;
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const at = (time: string) => `${tomorrow}T${time}:00.000Z`;

  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;

  function inVenue<T>(work: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      return work(tx as unknown as PrismaClient);
    });
  }

  const hold = (time: string) =>
    runWithVenueContext(venueId, () =>
      holdService.create({ venueId, date: tomorrow, time: at(time), partySize: 2 }, randomUUID())
    );

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    pool = new pg.Pool({ connectionString: DATABASE_URL! });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });

    await inVenue(async (tx) => {
      await tx.venue.create({
        data: {
          id: venueId,
          name: "Turn Time IT",
          slug: venueId,
          ianaTimezone: "UTC",
        },
      });
      const { id: weeklyScheduleId } = await tx.weeklySchedule.create({
        data: { venueId, name: "Regular", isDefault: true },
      });
      const service = async (name: string, opensAt: number, closesAt: number, rules?: object) => {
        const { id: venueServiceId } = await tx.venueService.create({ data: { venueId, name } });
        await tx.weeklyScheduleService.createMany({
          data: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            venueId,
            weeklyScheduleId,
            venueServiceId,
            weekday,
            opensAt,
            lastSeatingAt: closesAt - 60,
            closesAt,
            seating: { version: 1, interval: 30 },
            bookingTypes: ["online", "phone"],
            ...(rules ? { rules } : {}),
          })),
        });
      };
      await service("Lunch", 11 * 60, 15 * 60);
      await service("Dinner", 17 * 60, 23 * 60, {
        version: 1,
        durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 150 }],
      });
      const { id: floorPlanId } = await tx.floorPlan.create({
        data: { venueId, name: "Main", isActive: true, layoutJson: {} },
      });
      await tx.table.create({ data: { venueId, name: "T1", capacity: 2, floorPlanId } });
    });
  });

  afterAll(async () => {
    await inVenue(async (tx) => {
      await tx.reservationHold.deleteMany({ where: { venueId } });
      await tx.table.deleteMany({ where: { venueId } });
      await tx.floorPlan.deleteMany({ where: { venueId } });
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

  it("lunch keeps the venue's turn time", async () => {
    const result = await hold("12:00");
    expect(result).toMatchObject({ success: true, hold: { endTime: at("13:15") } });
  });

  it("dinner holds the table for dinner's own turn time", async () => {
    const result = await hold("18:00");
    expect(result).toMatchObject({ success: true, hold: { endTime: at("20:30") } });

    const { slots } = await runWithVenueContext(venueId, () =>
      availabilityService.getDayAvailability(venueId, tomorrow, 2)
    );
    const free = slots.filter((s) => s.available && s.time >= at("17:00")).map((s) => s.time);
    expect(free).toEqual([at("20:30"), at("21:00"), at("21:30"), at("22:00")]);
  });

  it("tells the staff assistant each service's own turn time (#14745)", async () => {
    const stay = (time: string) =>
      runWithVenueContext(venueId, () =>
        bookingStay(venueId, { start: at(time), partySize: 2 }, new Date())
      );
    expect(await stay("12:00")).toEqual({ minutes: 75 });
    expect(await stay("18:00")).toEqual({ minutes: 150 });
  });
});
