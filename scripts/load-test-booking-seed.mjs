#!/usr/bin/env node

/**
 * Seeds the two venues of the booking surge load test (#15067) into a local database.
 *
 *   node scripts/load-test-booking-seed.mjs --date YYYY-MM-DD            (re)create both venues
 *   node scripts/load-test-booking-seed.mjs --date YYYY-MM-DD --verify   fail if the surge venue is oversold
 *   node scripts/load-test-booking-seed.mjs --dry-run                    print the plan, touch nothing
 *
 * Refuses any DATABASE_URL that is not localhost. Uses the reservations service's generated client
 * and Postgres driver, so `pnpm install` must have run.
 */

import { createRequire } from "node:module";
import { CONTROL_VENUE, SURGE_VENUE, isLocalUrl } from "./load-test-booking-shared.mjs";

const SERVICE = "../services/reservations";
const DAYS_AHEAD = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

const VENUES = [SURGE_VENUE, CONTROL_VENUE];

const say = (line) => process.stdout.write(`${line}\n`);

function readDate(args) {
  const i = args.indexOf("--date");
  if (i === -1) return new Date(Date.now() + DAYS_AHEAD * MS_PER_DAY).toISOString().slice(0, 10);
  const date = args[i + 1] ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("--date must be YYYY-MM-DD");
  return date;
}

/** Why this DATABASE_URL may not be touched, or null. Never echoes it: it can hold a password. */
function refusal(url, dryRun) {
  if (!url) return dryRun ? null : "DATABASE_URL is not set";
  return isLocalUrl(url) ? null : "DATABASE_URL must point at localhost";
}

function connect(url) {
  // Named for where it resolves from: these are the service's dependencies, not this package's.
  const fromService = createRequire(new URL(`${SERVICE}/package.json`, import.meta.url));
  const { PrismaPg } = fromService("@prisma/adapter-pg");
  // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
  const { PrismaClient } = fromService("./src/generated/prisma/index.js");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

function inVenue(client, venueId, work) {
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
    return work(tx);
  });
}

async function removeVenue(tx, venueId) {
  const where = { venueId };
  for (const model of [
    "reservation",
    "reservationHold",
    "scheduledJob",
    "weeklyScheduleService",
    "weeklySchedule",
    "venueService",
    "table",
  ]) {
    await tx[model].deleteMany({ where });
  }
  await tx.venue.deleteMany({ where: { id: venueId } });
}

/** A UTC venue open 17:00 to 22:00 every day, online. */
async function createVenue(tx, { id, slug, name, tables }) {
  await tx.venue.create({ data: { id, slug, name, ianaTimezone: "UTC" } });
  await tx.table.createMany({
    data: Array.from({ length: tables }, (_, i) => ({
      venueId: id,
      name: `T${i + 1}`,
      capacity: 4,
      minCovers: 1,
    })),
  });
  const weekly = await tx.weeklySchedule.create({
    data: { venueId: id, name: "Regular", isDefault: true },
  });
  const service = await tx.venueService.create({ data: { venueId: id, name: "Dinner" } });
  await tx.weeklyScheduleService.createMany({
    data: WEEKDAYS.map((weekday) => ({
      venueId: id,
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
}

async function seed(client) {
  for (const venue of VENUES) {
    await inVenue(client, venue.id, async (tx) => {
      await removeVenue(tx, venue.id);
      await createVenue(tx, venue);
    });
    say(`seeded ${venue.slug}: ${venue.tables} tables`);
  }
}

/** The surge targets one seating, so it can never hold more bookings than it has tables. */
async function verify(client, date) {
  const surge = SURGE_VENUE;
  const booked = await inVenue(client, surge.id, (tx) =>
    tx.reservation.findMany({
      where: { venueId: surge.id, date: new Date(date), status: { not: "CANCELLED" } },
      select: { tableId: true },
    })
  );
  const distinct = new Set(booked.map((r) => r.tableId)).size;
  say(`${surge.slug} on ${date}: ${booked.length} bookings on ${distinct} tables`);
  if (booked.length > surge.tables || distinct !== booked.length) {
    throw new Error(`${surge.slug} is oversold: ${booked.length} bookings, ${surge.tables} tables`);
  }
}

async function main(args) {
  const dryRun = args.includes("--dry-run");
  const date = readDate(args);
  const url = process.env.DATABASE_URL;
  const refused = refusal(url, dryRun);
  if (refused) throw new Error(refused);
  if (dryRun) {
    say(JSON.stringify({ date, venues: VENUES }));
    return;
  }
  const client = connect(url);
  try {
    await (args.includes("--verify") ? verify(client, date) : seed(client));
  } finally {
    await client.$disconnect();
  }
}

main(process.argv.slice(2)).catch((error) => {
  // A refused connection has an empty message and only a code.
  process.stderr.write(`${error.message || error.code || String(error)}\n`);
  process.exitCode = 1;
});
