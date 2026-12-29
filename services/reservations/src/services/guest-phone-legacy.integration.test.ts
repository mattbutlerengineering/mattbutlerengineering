import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { prisma } from "./database.js";
import { guestService } from "./guest.js";
import { findGuestIdByOldPhone } from "./guest-old-phone.js";
import { linkOrCreateGuest } from "./guest-link.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof (#14563) that a guest saved before phones were normalised (#14279) is
 * recognised when they book again, instead of getting a second profile.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("a phone stored in an old format (real Postgres)", () => {
  const venueId = `guest-phone-it-${randomUUID()}`;
  let lockClient: pg.Client;
  let regularId: string;

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(async () => {
      await prisma.venue.create({
        data: { id: venueId, name: "Phone IT", slug: venueId, ianaTimezone: "UTC" },
      });
      const regular = await prisma.guest.create({
        data: { venueId, name: "Ana Ruiz", phone: "+1 (555) 123-4567" },
      });
      regularId = regular.id;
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

  it("gives a different number its own profile", async () => {
    const other = await inVenue(() =>
      guestService.findOrCreate(venueId, { name: "Bo Lund", phone: "+1 (555) 123-4568" })
    );
    expect(other.id).not.toBe(regularId);
  });

  it("links a booking to the guest instead of making a second profile", async () => {
    const linked = await inVenue(() =>
      linkOrCreateGuest({ venueId, guestName: "Ana Ruiz", guestPhone: "+1 555 123 4567" })
    );
    expect(linked).toEqual({ ok: true, guestId: regularId });
  });

  it.each([
    ["en dashes", "555\u2013200\u20130001", "5552000001"],
    ["non-breaking spaces", "555\u00a0200\u00a00002", "5552000002"],
    ["a plus after a space", " +44 20 7946 0003", "+442079460003"],
  ])("matches a phone stored with %s", async (_label, stored, normalised) => {
    const guest = await inVenue(() =>
      prisma.guest.create({ data: { venueId, name: "Separator", phone: stored } })
    );
    expect(await inVenue(() => findGuestIdByOldPhone(venueId, normalised, null))).toBe(guest.id);
    await inVenue(() => prisma.guest.delete({ where: { id: guest.id } }));
  });

  it("keeps a number with a country code apart from one without", async () => {
    expect(await inVenue(() => findGuestIdByOldPhone(venueId, "15551234567", null))).toBeNull();
  });

  it("picks the profile the backfill keeps, and none when the names differ", async () => {
    const [mostVisits, withEmail] = await inVenue(async () => [
      await prisma.guest.create({
        data: { venueId, name: "Cy Moss", phone: "555 300 0000", visitCount: 9 },
      }),
      await prisma.guest.create({
        data: { venueId, name: "Cy", phone: "555-300-0000", email: "cy@example.com" },
      }),
    ]);
    expect(await inVenue(() => findGuestIdByOldPhone(venueId, "5553000000", null))).toBe(
      withEmail.id
    );

    await inVenue(() =>
      prisma.guest.update({ where: { id: mostVisits.id }, data: { name: "Di Moss" } })
    );
    expect(await inVenue(() => findGuestIdByOldPhone(venueId, "5553000000", null))).toBeNull();
    await inVenue(() =>
      prisma.guest.deleteMany({ where: { id: { in: [mostVisits.id, withEmail.id] } } })
    );
  });

  it("finds the guest again after their phone is rewritten in the current format", async () => {
    const found = await inVenue(() =>
      guestService.findOrCreate(venueId, { name: "Ana Ruiz", phone: "+15551234567" })
    );
    expect(found).toMatchObject({ id: regularId, phone: "+15551234567" });
    const all = await inVenue(() => prisma.guest.findMany({ where: { venueId } }));
    expect(all).toHaveLength(2);
  });

  describe("once the venue's address names a country (#14400)", () => {
    const address = {
      line1: "1 Main St",
      city: "Austin",
      region: "TX",
      postalCode: "78701",
      country: "US",
    };

    beforeAll(() =>
      inVenue(() =>
        prisma.venue.update({
          where: { id: venueId },
          data: { settings: { profile: { address } } },
        })
      )
    );

    it("reaches one profile with and without the country code", async () => {
      const guest = await inVenue(() =>
        guestService.findOrCreate(venueId, { name: "Eve Hart", phone: "+15554000001" })
      );
      const again = await inVenue(() =>
        guestService.findOrCreate(venueId, { name: "Eve Hart", phone: "(555) 400-0001" })
      );
      expect(again.id).toBe(guest.id);
    });

    it("recognises a guest saved without a code before the country was known", async () => {
      const saved = await inVenue(() =>
        prisma.guest.create({ data: { venueId, name: "Finn Oke", phone: "5554000002" } })
      );
      for (const phone of ["555 400 0002", "+1 555 400 0002"]) {
        expect((await inVenue(() => guestService.findByPhone(venueId, phone)))?.id).toBe(saved.id);
      }
    });

    it("still finds a guest by email when their phone now matches another profile", async () => {
      const byEmail = await inVenue(() =>
        prisma.guest.create({
          data: { venueId, name: "Hal Roe", email: "hal@example.com", phone: "5554000004" },
        })
      );
      await inVenue(() =>
        prisma.guest.create({ data: { venueId, name: "Hal", phone: "+15554000004" } })
      );
      const found = await inVenue(() =>
        guestService.findOrCreate(venueId, {
          name: "Hal Roe",
          email: "hal@example.com",
          phone: "(555) 400-0004",
          dietaryRestrictions: ["vegan"],
        })
      );
      expect(found).toMatchObject({
        id: byEmail.id,
        phone: "5554000004",
        dietaryRestrictions: ["vegan"],
      });
    });

    it("keeps the same local number in another country apart", async () => {
      await inVenue(() =>
        guestService.findOrCreate(venueId, { name: "Gus Lee", phone: "5554000003" })
      );
      expect(await inVenue(() => guestService.findByPhone(venueId, "+52 555 400 0003"))).toBeNull();
    });
  });
});
