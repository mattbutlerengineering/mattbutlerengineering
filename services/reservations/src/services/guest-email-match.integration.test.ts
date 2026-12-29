import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { prisma } from "./database.js";
import { guestService } from "./guest.js";
import { recognizeGuest } from "./guest-recognition.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof (#14472) that a guest's email matches only itself. A case-insensitive `equals` runs as
 * SQL ILIKE, where "_" stands for any character, so "ana_ruiz@" would match "ana.ruiz@".
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("a guest's email matches only itself (real Postgres)", () => {
  const venueId = `guest-email-it-${randomUUID()}`;
  let lockClient: pg.Client;

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(async () => {
      await prisma.venue.create({
        data: { id: venueId, name: "Email IT", slug: venueId, ianaTimezone: "UTC" },
      });
      await prisma.guest.create({
        data: { venueId, name: "Ana Ruiz", email: "Ana.Ruiz@example.com" },
      });
    });
  });

  afterAll(async () => {
    await inVenue(async () => {
      await prisma.guest.deleteMany({ where: { venueId } });
      await prisma.venue.delete({ where: { id: venueId } });
    });
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("recognizes the guest whatever the letter case", async () => {
    const found = await inVenue(() => recognizeGuest(venueId, "ana.ruiz@EXAMPLE.com"));
    expect(found).toMatchObject({ recognized: true, firstName: "Ana" });
  });

  it("does not recognize an address that differs by a dot and an underscore", async () => {
    const found = await inVenue(() => recognizeGuest(venueId, "ana_ruiz@example.com"));
    expect(found.recognized).toBe(false);
  });

  it("gives the other address its own profile", async () => {
    const other = await inVenue(() =>
      guestService.findOrCreate(venueId, { name: "Someone Else", email: "ana_ruiz@example.com" })
    );
    const all = await inVenue(() => prisma.guest.findMany({ where: { venueId } }));
    expect(all).toHaveLength(2);
    expect(other.email).toBe("ana_ruiz@example.com");
  });

  it("keeps one profile when one address is booked twice at once in different capitals", async () => {
    const [first, second] = await inVenue(() =>
      Promise.all([
        guestService.findOrCreate(venueId, { name: "Bo Diaz", email: "Bo.Diaz@example.com" }),
        guestService.findOrCreate(venueId, { name: "Bo Diaz", email: "bo.diaz@example.com" }),
      ])
    );

    expect(second.id).toBe(first.id);
    const emails = await inVenue(() =>
      prisma.guest.findMany({ where: { venueId, name: "Bo Diaz" } })
    );
    expect(emails).toHaveLength(1);
  });
});
