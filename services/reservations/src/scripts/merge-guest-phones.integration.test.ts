import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, prisma } from "../services/database.js";
import type { PrismaClient } from "../generated/prisma/index.js";
import { runWithVenueContext } from "../services/venue-context-store.js";
import { mergeGuestPhones } from "./merge-guest-phones.js";

/**
 * Real-Postgres proof for the guest phone backfill (#14314): foreign keys, the unique
 * (venueId, phone) key and row-level security all apply.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("mergeGuestPhones (real Postgres)", () => {
  const venueId = `guest-merge-it-${randomUUID()}`;
  const client = db.prisma as unknown as PrismaClient;
  let lockClient: pg.Client;
  let tableId: string;

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);
  const run = (apply: boolean) => mergeGuestPhones(client, { apply, venueId });
  const guests = () =>
    inVenue(() => prisma.guest.findMany({ where: { venueId }, orderBy: { name: "asc" } }));
  const addGuest = (name: string, phone: string, extra: { email?: string; visitCount?: number }) =>
    inVenue(() => prisma.guest.create({ data: { venueId, name, phone, ...extra } }));

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(async () => {
      await prisma.venue.create({
        data: { id: venueId, name: "Merge IT", slug: venueId, ianaTimezone: "UTC" },
      });
      const table = await prisma.table.create({
        data: { venueId, name: "1", capacity: 4 },
      });
      tableId = table.id;
    });
  });

  beforeEach(async () => {
    await inVenue(async () => {
      await prisma.reservation.deleteMany({ where: { venueId } });
      await prisma.guest.deleteMany({ where: { venueId } });
    });
  });

  afterAll(async () => {
    await inVenue(async () => {
      await prisma.reservation.deleteMany({ where: { venueId } });
      await prisma.guest.deleteMany({ where: { venueId } });
      await prisma.table.deleteMany({ where: { venueId } });
      await prisma.venue.delete({ where: { id: venueId } });
    });
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  async function seedPair() {
    const keep = await addGuest("Ana", "+15551234567", { visitCount: 2 });
    const absorb = await addGuest("Ana R", "+1 (555) 123-4567", { visitCount: 1 });
    await inVenue(async () => {
      await prisma.reservation.create({
        data: {
          venueId,
          tableId,
          guestId: absorb.id,
          partySize: 2,
          date: new Date("2026-06-01"),
          startTime: new Date("2026-06-01T18:00:00Z"),
          endTime: new Date("2026-06-01T20:00:00Z"),
        },
      });
      await prisma.guestMembership.create({ data: { venueId, guestId: absorb.id } });
      await prisma.guestWinBack.create({
        data: { venueId, guestId: absorb.id, claimedAt: new Date("2026-05-01T00:00:00Z") },
      });
      await prisma.guestWinBack.create({ data: { venueId, guestId: keep.id } });
    });
    return { keep, absorb };
  }

  it("changes nothing on a dry run and says what it would do", async () => {
    const { keep, absorb } = await seedPair();
    const before = await guests();
    const report = await run(false);
    expect(report.merged).toEqual([{ venueId, survivorId: keep.id, absorbedIds: [absorb.id] }]);
    expect(report).toMatchObject({ applied: false, review: [], failed: [] });
    expect(await guests()).toEqual(before);
  });

  it("moves bookings, membership and win-back claim to the kept profile", async () => {
    const { keep, absorb } = await seedPair();
    const onMerge = vi.fn();
    const report = await mergeGuestPhones(client, { apply: true, venueId, onMerge });
    expect(report.failed).toEqual([]);
    expect(onMerge.mock.calls).toEqual([[report.merged[0]]]);
    expect(report.merged).toEqual([{ venueId, survivorId: keep.id, absorbedIds: [absorb.id] }]);

    const left = await guests();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: keep.id, visitCount: 3, phone: "+15551234567" });
    await inVenue(async () => {
      expect(await prisma.reservation.count({ where: { venueId, guestId: keep.id } })).toBe(1);
      expect(await prisma.guestMembership.count({ where: { guestId: keep.id } })).toBe(1);
      const winBacks = await prisma.guestWinBack.findMany({ where: { venueId } });
      expect(winBacks).toHaveLength(1);
      expect(winBacks[0]).toMatchObject({
        guestId: keep.id,
        claimedAt: new Date("2026-05-01T00:00:00Z"),
      });
    });
  });

  it("keeps when each moved booking last changed", async () => {
    const { keep, absorb } = await seedPair();
    // A cancelled booking's last change is read as its cancel time.
    const cancelledAt = new Date("2026-05-02T09:30:15.123Z");
    await inVenue(() =>
      prisma.reservation.updateMany({
        where: { venueId, guestId: absorb.id },
        data: { status: "CANCELLED", updatedAt: cancelledAt },
      })
    );
    expect(await run(true)).toMatchObject({ merged: [{ survivorId: keep.id }], failed: [] });
    const moved = await inVenue(() => prisma.reservation.findMany({ where: { venueId } }));
    expect(moved).toMatchObject([
      { guestId: keep.id, status: "CANCELLED", updatedAt: cancelledAt },
    ]);
  });

  it("moves a win-back claim over when the kept profile has none", async () => {
    const keep = await addGuest("Ana", "+15551234567", { visitCount: 2 });
    const absorb = await addGuest("Ana R", "+1 555 123 4567", {});
    await inVenue(() =>
      prisma.guestWinBack.create({
        data: { venueId, guestId: absorb.id, claimedAt: new Date("2026-05-01T00:00:00Z") },
      })
    );
    expect(await run(true)).toMatchObject({ merged: [{ survivorId: keep.id }], failed: [] });
    const winBacks = await inVenue(() => prisma.guestWinBack.findMany({ where: { venueId } }));
    expect(winBacks).toMatchObject([{ guestId: keep.id }]);
  });

  it("rewrites a lone old-format phone and finds nothing on a second run", async () => {
    await addGuest("Solo", "(555) 987-6543", {});
    expect(await run(true)).toMatchObject({ rewritten: 1, merged: [] });
    expect((await guests())[0]?.phone).toBe("5559876543");
    expect(await run(true)).toMatchObject({ rewritten: 0, merged: [], review: [], failed: [] });
  });

  it("adds the venue's country code, merging the pairs it reveals (#14400)", async () => {
    const setSettings = (settings: object) =>
      inVenue(() => prisma.venue.update({ where: { id: venueId }, data: { settings } }));
    await addGuest("Ana", "+15551234567", { visitCount: 2 });
    await addGuest("Ana R", "5551234567", { visitCount: 1 });
    await addGuest("Bo", "5551234568", {});
    await addGuest("Cy", "+525551234567", {});
    expect(await run(true)).toMatchObject({ rewritten: 0, merged: [] });

    await setSettings({
      profile: {
        address: {
          line1: "1 Main St",
          city: "Austin",
          region: "TX",
          postalCode: "78701",
          country: "US",
        },
      },
    });
    try {
      expect(await run(true)).toMatchObject({ rewritten: 1, merged: [expect.anything()] });
    } finally {
      await setSettings({});
    }

    expect(
      (await guests()).map(({ name, phone, visitCount }) => [name, phone, visitCount])
    ).toEqual([
      ["Ana", "+15551234567", 3],
      ["Bo", "+15551234568", 0],
      ["Cy", "+525551234567", 0],
    ]);
  });

  it("keeps revoked agent tokens and writes the combined history", async () => {
    const keep = await inVenue(() =>
      prisma.guest.create({
        data: {
          venueId,
          name: "Ana",
          phone: "+15551234567",
          email: "ana@example.com",
          lifetimeSpend: "10.10",
          dietaryRestrictions: ["Peanuts"],
        },
      })
    );
    const absorb = await inVenue(() =>
      prisma.guest.create({
        data: {
          venueId,
          name: "Ana Ruiz",
          phone: "+1 555 123 4567",
          lifetimeSpend: "20.20",
          dietaryRestrictions: ["Shellfish"],
          tags: ["vip"],
        },
      })
    );
    await inVenue(() =>
      prisma.guestAgentToken.create({
        data: {
          venueId,
          guestId: absorb.id,
          tokenHash: randomUUID(),
          prefix: "mbe_gat_",
          label: "old",
          maxPartySize: 2,
          maxDepositCents: 0,
          revokedAt: new Date("2026-05-01T00:00:00Z"),
        },
      })
    );
    await run(true);
    const [left] = await guests();
    expect(left).toMatchObject({
      id: keep.id,
      email: "ana@example.com",
      dietaryRestrictions: ["Peanuts", "Shellfish"],
      tags: ["vip"],
      staffNotes: null,
    });
    expect(left?.lifetimeSpend?.toFixed(2)).toBe("30.30");
    const tokens = await inVenue(() => prisma.guestAgentToken.findMany({ where: { venueId } }));
    expect(tokens).toMatchObject([{ guestId: keep.id }]);
  });

  it("refuses an empty or unknown venue instead of falling back to every venue", async () => {
    await seedPair();
    for (const bad of ["", "no-such-venue"]) {
      await expect(mergeGuestPhones(client, { apply: true, venueId: bad })).rejects.toThrow(
        /unknown venue/i
      );
    }
    expect(await guests()).toHaveLength(2);
  });

  it("reports a venue it cannot read and carries on", async () => {
    const broken = new Proxy(client, {
      get: (target, key) =>
        key === "$transaction"
          ? async (work: (tx: unknown) => unknown, options?: unknown) =>
              (target.$transaction as (...args: unknown[]) => unknown)(async (tx: object) => {
                const blocked = new Proxy(tx, {
                  get: (inner, name) => {
                    if (name === "guest") throw Object.assign(new Error("secret"), { code: "X1" });
                    return Reflect.get(inner, name) as unknown;
                  },
                });
                return work(blocked);
              }, options)
          : (Reflect.get(target, key) as unknown),
    });
    const report = await mergeGuestPhones(broken, { apply: true, venueId });
    expect(report.failed).toEqual([{ venueId, guestIds: [], code: "X1" }]);
  });

  it("leaves clashing profiles and unreadable phones untouched and reports ids only", async () => {
    const a = await addGuest("Ana", "+15551234567", { email: "ana@example.com" });
    const b = await addGuest("Ben", "+1 555 123 4567", { email: "ben@example.com" });
    await addGuest("Cy", "n/a", {});
    const report = await run(true);
    expect(report.review).toEqual([
      { venueId, reasons: ["name", "email"], guestIds: expect.arrayContaining([a.id, b.id]) },
    ]);
    expect(report.unreadable).toBe(1);
    expect(await guests()).toHaveLength(3);
    // More digits than "555": a random id in the report can hold those three.
    expect(JSON.stringify(report)).not.toMatch(/555\D?123|example\.com|Ana|Ben/);
  });
});
