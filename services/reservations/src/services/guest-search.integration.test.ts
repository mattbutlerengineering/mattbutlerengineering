import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { guestService } from "./guest.js";
import { reservationService } from "./reservation.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof that guest search finds the same person however the name or phone is typed
 * (#14569, #14570). Accents are stripped in SQL, which no mock shows.
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("guest search (real Postgres)", () => {
  const venueId = `search-it-${randomUUID()}`;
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

    await seed(async (tx) => {
      await tx.venue.create({
        data: { id: venueId, name: "Search IT", slug: venueId, ianaTimezone: "UTC" },
      });
      await tx.guest.createMany({
        data: [
          { venueId, name: "José Núñez", phone: "+525512345678" },
          { venueId, name: "Jose Plain" },
          { venueId, name: "Jane Doe", phone: "+447700900123" },
          { venueId, name: "Tom Hall", phone: "07700900456" },
          { venueId, name: "100% Fun" },
          { venueId, name: "Old Spaces", phone: "+44 7733 444555" },
          { venueId, name: "Old Brackets", phone: "(415) 555-0142" },
          { venueId, name: "Kept Zero", phone: "+4407711222777" },
          { venueId, name: "Last Four", phone: "+15550000789" },
          { venueId, name: "Middle Digits", phone: "+17892223333" },
          { venueId, name: "Zoé Recent", lastVisit: new Date("2026-01-01T19:00:00Z") },
        ],
      });
      // One statement: as many rows sent one by one can log a slow query on a busy machine.
      await tx.$executeRaw`
        INSERT INTO guests (id, venue_id, name, last_visit, updated_at)
        SELECT ${venueId} || '-zoe-' || i, ${venueId}, 'Zoé ' || i, '2020-01-01T19:00:00Z', now()
        FROM generate_series(1, 1000) AS i
      `;
      // 50 recent visitors who merely contain "ann", ahead of two never-visited guests named "Ann".
      await tx.$executeRaw`
        INSERT INTO guests (id, venue_id, name, last_visit, updated_at)
        SELECT ${venueId} || '-joanna-' || i, ${venueId}, 'Joanna ' || i, '2026-02-01T19:00:00Z', now()
        FROM generate_series(1, 50) AS i
      `;
      await tx.guest.createMany({
        data: [
          { venueId, name: "Ann" },
          { venueId, name: "Ánn" },
        ],
      });
      const { id: tableId } = await tx.table.create({
        data: { venueId, name: "Search 1", capacity: 4 },
      });
      const booking = (guestName: string, day: string) => ({
        venueId,
        tableId,
        guestName,
        partySize: 2,
        date: new Date(day),
        startTime: new Date(`${day}T19:00:00Z`),
        endTime: new Date(`${day}T20:00:00Z`),
      });
      await tx.reservation.createMany({
        data: [
          booking("José Walk-in", "2026-03-01"),
          booking("Jose Table", "2026-03-02"),
          booking("Zoé B", "2026-03-03"),
          booking("50% Club", "2026-03-04"),
        ],
      });
    });
  });

  afterAll(async () => {
    try {
      await seed(async (tx) => {
        await tx.reservation.deleteMany({ where: { venueId } });
        await tx.table.deleteMany({ where: { venueId } });
        await tx.guest.deleteMany({ where: { venueId } });
        await tx.venue.deleteMany({ where: { id: venueId } });
      });
    } finally {
      await prisma.$disconnect();
      await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
      await lockClient.end();
    }
  });

  const found = async (query: string) => {
    const { data, pagination } = await runWithVenueContext(venueId, () =>
      guestService.search({ venueId, query })
    );
    expect(pagination.total).toBe(data.length);
    return data.map((guest) => guest.name).sort();
  };

  it.each([
    ["jose", ["Jose Plain", "José Núñez"]],
    ["José", ["Jose Plain", "José Núñez"]],
    ["nunez", ["José Núñez"]],
    ["NÚÑ", ["José Núñez"]],
    ["Jane Doe ", ["Jane Doe"]],
    ["100%", ["100% Fun"]],
  ])("finds a name typed as %j", async (query, names) => {
    expect(await found(query)).toEqual(names);
  });

  it.each([
    ["jose", undefined, ["Jose Table", "José Walk-in"]],
    ["José", undefined, ["Jose Table", "José Walk-in"]],
    ["jose", "2026-03-01", ["José Walk-in"]],
    ["ZOE", undefined, ["Zoé B"]],
    ["50%", undefined, ["50% Club"]],
    ["%", undefined, ["50% Club"]],
  ])("finds bookings by a name typed as %j on %s (#14762)", async (guestName, date, names) => {
    const { data, pagination } = await runWithVenueContext(venueId, () =>
      reservationService.list({ page: 1, limit: 10, venueId, guestName, ...(date && { date }) })
    );
    expect(data.map((row) => row.guestName)).toEqual(names);
    expect(pagination.total).toBe(names.length);
  });

  it("lists the latest visitor first when very many accented names match", async () => {
    const { data } = await runWithVenueContext(venueId, () =>
      guestService.search({ venueId, query: "zoe" })
    );
    expect(data[0]?.name).toBe("Zoé Recent");
  });

  it.each(["Ann", " ann "])("lists guests named exactly %j first (#15675)", async (query) => {
    const { data, pagination } = await runWithVenueContext(venueId, () =>
      guestService.search({ venueId, query })
    );
    expect(
      data
        .slice(0, 2)
        .map((guest) => guest.name)
        .sort()
    ).toEqual(["Ann", "Ánn"]);
    expect(new Set(data.map((guest) => guest.id)).size).toBe(50);
    expect(pagination.total).toBe(52);
  });

  it.each([
    ["07700 900123", ["Jane Doe"]],
    ["(07700) 900123", ["Jane Doe"]],
    ["0044 7700 900123", ["Jane Doe"]],
    ["+44 7700 900123", ["Jane Doe"]],
    ["07700900456", ["Tom Hall"]],
    ["7700 900", ["Jane Doe", "Tom Hall"]],
    ["0789", ["Last Four"]],
    ["+44 (0)7700 900123", ["Jane Doe"]],
    ["+44 (0)7711 222777", ["Kept Zero"]],
    ["07733 444555", ["Old Spaces"]],
    ["+447733444555", ["Old Spaces"]],
    ["4155550142", ["Old Brackets"]],
    ["0142", ["Old Brackets"]],
  ])("finds a phone typed as %j", async (query, names) => {
    expect(await found(query)).toEqual(names);
  });
});
