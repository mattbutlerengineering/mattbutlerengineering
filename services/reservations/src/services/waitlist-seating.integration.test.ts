import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { prisma } from "./database.js";
import { reservationService } from "./reservation.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { assembleRecoveryEvidence } from "./recovery-case.js";
import { latestBookingLocale } from "./win-back-store.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { tableCombinationService } from "./table-combination.js";
import { waitlistService } from "./waitlist.js";

/**
 * Real-Postgres proof of #14803: a party seated from the waitlist joins the guest profile its phone
 * matches, under row-level security.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("seating a party from the waitlist (real Postgres)", () => {
  const venueId = `waitlist-seat-it-${randomUUID()}`;
  let lockClient: pg.Client;

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  const seat = async (guestPhone: string) => {
    const entry = await waitlistService.create({
      venueId,
      partySize: 2,
      guestName: "Ana",
      guestPhone,
      locale: "es-MX",
    });
    const table = await prisma.table.create({
      data: { venueId, name: `T-${guestPhone}`, capacity: 4 },
    });
    const result = await reservationService.createWalkIn({
      venueId,
      tableId: table.id,
      partySize: 2,
      guestName: "Ana",
      waitlistEntryId: entry.id,
    });
    if (!result.success) throw new Error(JSON.stringify(result.refusal));
    return prisma.reservation.findUniqueOrThrow({ where: { id: result.reservation.id } });
  };

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(() =>
      prisma.venue.create({
        data: { id: venueId, name: "Waitlist IT", slug: venueId, ianaTimezone: "UTC" },
      })
    );
  });

  afterAll(async () => {
    // The event logs are append-only for the app role, so clean up as the owner.
    await lockClient.query("SELECT set_config('app.venue_id', $1, false)", [venueId]);
    for (const table of [
      "waitlist_entries",
      "table_events",
      "reservation_events",
      "reservations",
      "table_combination_members",
      "table_combinations",
      "tables",
      "guests",
    ]) {
      await lockClient.query(`DELETE FROM ${table} WHERE venue_id = $1`, [venueId]);
    }
    await lockClient.query("DELETE FROM venues WHERE id = $1", [venueId]);
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("joins the profile with the same phone, in the language they joined in", async () => {
    await inVenue(async () => {
      const ana = await prisma.guest.create({
        data: { venueId, name: "Ana Ruiz", phone: "+12125550100" },
      });
      expect(await seat("+1 (212) 555-0100")).toMatchObject({ guestId: ana.id, locale: "es-MX" });
    });
  });

  it("holds the table for as long as the venue says such a party stays (#14815)", async () => {
    await inVenue(async () => {
      const durationRules = [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 150 }];
      await prisma.venue.update({ where: { id: venueId }, data: { settings: { durationRules } } });
      const seated = await seat("+12125550133");
      expect(seated.endTime.getTime() - seated.startTime.getTime()).toBe(150 * 60_000);

      // Booked again in two hours: the walk-in still sits there, as it could before.
      const table = await prisma.table.create({ data: { venueId, name: "T-soon", capacity: 4 } });
      const start = new Date(Date.now() + 120 * 60_000);
      await prisma.reservation.create({
        data: {
          venueId,
          tableId: table.id,
          partySize: 2,
          date: seated.date,
          startTime: start,
          endTime: new Date(start.getTime() + 60 * 60_000),
        },
      });
      const walkIn = await reservationService.createWalkIn({
        venueId,
        tableId: table.id,
        partySize: 2,
      });
      if (!walkIn.success) throw new Error(JSON.stringify(walkIn.refusal));
      const { startTime, endTime } = walkIn.reservation;
      expect(Date.parse(endTime) - Date.parse(startTime)).toBe(90 * 60_000);
    });
  });

  it("shows a complaint how long the party waited (#14813)", async () => {
    await inVenue(async () => {
      const seated = await seat("+12125550122");
      const { snapshot } = await inVenueTransaction(prisma, venueId, (tx) =>
        assembleRecoveryEvidence(tx, { venueId, reservationId: seated.id })
      );
      expect(snapshot.waitlistEntries).toMatchObject([{ status: "seated", partySize: 2 }]);
    });
  });

  it("knows a guest's language from what they chose, not from English that staff never picked", async () => {
    await inVenue(async () => {
      const guest = await prisma.guest.create({
        data: { venueId, name: "Luz", phone: "+12125550111" },
      });
      const table = await prisma.table.create({ data: { venueId, name: "T-luz", capacity: 4 } });
      const book = (day: string, source: string | null, locale: string) =>
        prisma.reservation.create({
          data: {
            venueId,
            guestId: guest.id,
            tableId: table.id,
            partySize: 2,
            date: new Date(day),
            startTime: new Date(`${day}T18:00:00Z`),
            endTime: new Date(`${day}T19:30:00Z`),
            source,
            locale,
          },
        });

      await book("2027-01-01", "staff", "en-US");
      expect(await latestBookingLocale(venueId, guest.id)).toBeUndefined();
      await book("2027-01-02", "direct", "es-MX");
      await book("2027-01-03", "staff", "en-US");
      expect(await latestBookingLocale(venueId, guest.id)).toBe("es-MX");

      const booked = await reservationService.createWithConflictCheck({
        venueId,
        tableId: table.id,
        guestId: guest.id,
        partySize: 2,
        date: "2027-01-04",
        startTime: "2027-01-04T18:00:00Z",
        endTime: "2027-01-04T19:30:00Z",
      });
      if (!booked.success) throw new Error(JSON.stringify(booked.refusal));
      const row = await prisma.reservation.findUniqueOrThrow({
        where: { id: booked.reservation.id },
      });
      expect(row.locale).toBe("es-MX");

      await book("2027-01-05", "direct", "en-US");
      expect(await latestBookingLocale(venueId, guest.id)).toBe("en-US");
    });
  });

  describe("joined tables (#15075)", () => {
    const joinTables = async (name: string) => {
      const tables = await Promise.all(
        ["A", "B"].map((side) =>
          prisma.table.create({ data: { venueId, name: `${name}-${side}`, capacity: 4 } })
        )
      );
      const tableIds = tables.map(({ id }) => id);
      const joined = await tableCombinationService.create(venueId, {
        name,
        tableIds,
        minSeats: 5,
        maxSeats: 8,
      });
      if (!joined.ok) throw new Error(JSON.stringify(joined.error));
      return { tableIds, combinationId: joined.combination.id };
    };
    const wait = (partySize: number, guestPhone: string) =>
      waitlistService.create({ venueId, partySize, guestName: "Big party", guestPhone });
    const statuses = async (tableIds: string[]) =>
      (await prisma.table.findMany({ where: { id: { in: tableIds } } })).map((t) => t.status);

    it("quotes no wait, then seats the party on every table of the join", async () => {
      await inVenue(async () => {
        const { tableIds, combinationId } = await joinTables("free");
        const entry = await wait(8, "+12125550181");
        expect(entry.estimatedWaitMinutes).toBe(0);

        const result = await reservationService.createWalkIn({
          venueId,
          tableId: tableIds[0]!,
          combinationId,
          partySize: 8,
          waitlistEntryId: entry.id,
        });

        if (!result.success) throw new Error(JSON.stringify(result.refusal));
        expect(result.reservation.combinationId).toBe(combinationId);
        expect(result.tables?.map(({ id }) => id).sort()).toEqual([...tableIds].sort());
        expect(await statuses(tableIds)).toEqual(["OCCUPIED", "OCCUPIED"]);
      });
    });

    it("writes nothing when one table of the join is in use", async () => {
      await inVenue(async () => {
        const { tableIds, combinationId } = await joinTables("half");
        await prisma.table.update({ where: { id: tableIds[1]! }, data: { status: "DIRTY" } });
        const entry = await wait(8, "+12125550182");

        const result = await reservationService.createWalkIn({
          venueId,
          tableId: tableIds[0]!,
          combinationId,
          partySize: 8,
          waitlistEntryId: entry.id,
        });

        expect(result).toMatchObject({ success: false, refusal: { code: "table-not-free" } });
        expect((await statuses(tableIds)).sort()).toEqual(["AVAILABLE", "DIRTY"]);
        expect(await prisma.reservation.count({ where: { venueId, combinationId } })).toBe(0);
        expect(await waitlistService.getById(entry.id)).toMatchObject({ status: "waiting" });
      });
    });

    it("refuses a party the join is too big for", async () => {
      await inVenue(async () => {
        const { tableIds, combinationId } = await joinTables("small");
        const result = await reservationService.createWalkIn({
          venueId,
          tableId: tableIds[0]!,
          combinationId,
          partySize: 2,
        });
        expect(result).toMatchObject({
          success: false,
          refusal: { kind: "party_does_not_fit" },
        });
      });
    });
  });

  it("stays without a profile when the phone is new, and creates none", async () => {
    await inVenue(async () => {
      expect(await seat("+12125550199")).toMatchObject({ guestId: null });
      expect(await prisma.guest.count({ where: { venueId, phone: "+12125550199" } })).toBe(0);
    });
  });
});
