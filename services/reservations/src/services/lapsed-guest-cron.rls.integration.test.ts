import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID, randomBytes } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/index.js";
import { findGuestsForVenue, getAllVenueIds } from "./lapsed-guest-cron.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { withVenueScopedQueries } from "./venue-scoped-prisma.js";
import {
  claimWinBack,
  markWinBackSent,
  releaseWinBackClaim,
  winBackStatusFor,
  WIN_BACK_COOLDOWN_MS,
} from "./win-back-store.js";

/**
 * Real-Postgres regression test for issue #5401: the lapsed-guest cron
 * reading RLS-protected `guests` from a background interval with no HTTP
 * request context. The fix is per-venue `setVenueContext` (ADR-026 §4) —
 * each venue's scan opens its own transaction and sets `app.venue_id` to
 * that venue as the first statement. `lapsed-guest-cron.test.ts` proves that
 * wiring shape against a mock; only a real database can prove the RLS
 * policies then actually let the rows through.
 *
 * Deliberately does NOT reuse `DATABASE_URL`'s own role for the assertions.
 * The migrations now `FORCE ROW LEVEL SECURITY`, so the owning connection is
 * subject to the policies too, but this suite still proves the cron's
 * non-owner read path: it creates a fresh, non-owner, non-superuser role and
 * runs every assertion through it. Owner seed writes set `app.venue_id` in
 * the same transaction, because `venue_isolation` and `guest_isolation`
 * reject an insert whose venue does not match that setting.
 *
 * Requires a real, reachable Postgres at `DATABASE_URL` with this service's
 * migrations already applied (the `postgresql://test:test@localhost:5432/test`
 * convention CI's `build` job (migration validation step) already uses). Skips loudly
 * (`describe.skipIf`, not a silent no-op) when `DATABASE_URL` is unset,
 * rather than reporting a hidden pass for a suite that never ran — the
 * "invisible spec" antipattern documented in
 * .claude/rules/gotchas.md#build--pnpm--turbo.
 *
 * Serialised against `../routes/rls-isolation.integration.test.ts` by the
 * advisory lock below: that suite enables `FORCE ROW LEVEL SECURITY` on these
 * same tables for its duration, and vitest runs test files in parallel
 * workers, so without the lock this suite's owner-side seed writes can land
 * inside that window and be rejected — measured, `42501 new row violates
 * row-level security policy for table "guests"` on roughly one run in ten.
 */
const DATABASE_URL = process.env.DATABASE_URL;

/**
 * Advisory-lock key shared with `../routes/rls-isolation.integration.test.ts`
 * — both real-Postgres suites hold it for their whole run so neither observes
 * the other's `FORCE ROW LEVEL SECURITY` window. Held on a DEDICATED
 * `pg.Client`: `pg_advisory_lock` is session-scoped, and a pool hands out an
 * arbitrary connection per query, so a lock taken through one could be
 * released on a different session than took it — i.e. never released.
 */
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)(
  "lapsed-guest-cron RLS integration (ADR-026 §4 per-venue set_config, issue #5401)",
  () => {
    const nonOwnerRole = `rls_it_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    // Generated per test run rather than hardcoded -- this role has LOGIN,
    // scoped to this test's own lifetime and dropped in afterAll, so no fixed
    // password literal should sit in a public repo even though it grants
    // nothing beyond this test's own throwaway fixture data.
    const nonOwnerPassword = randomBytes(24).toString("hex");

    let lockClient: pg.Client;
    let ownerPool: pg.Pool;
    let ownerPrisma: PrismaClient;
    let appPool: pg.Pool;
    let appPrisma: PrismaClient;
    let venueA: { id: string };
    let venueB: { id: string };

    function connect(connectionString: string): [pg.Pool, PrismaClient] {
      const pool = new pg.Pool({ connectionString });
      return [pool, new PrismaClient({ adapter: new PrismaPg(pool) })];
    }

    beforeAll(async () => {
      lockClient = new pg.Client({ connectionString: DATABASE_URL! });
      await lockClient.connect();
      await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

      [ownerPool, ownerPrisma] = connect(DATABASE_URL!);

      // A fresh, non-owner, non-superuser role with ordinary DML privileges
      // only -- deliberately no BYPASSRLS and no role membership granting it.
      // See the module doc comment above for why testing through the owning
      // connection would prove nothing here.
      await ownerPrisma.$executeRawUnsafe(
        `CREATE ROLE "${nonOwnerRole}" LOGIN PASSWORD '${nonOwnerPassword}'`
      );
      await ownerPrisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${nonOwnerRole}"`);
      await ownerPrisma.$executeRawUnsafe(
        `GRANT SELECT, INSERT ON "venues", "guests", "reservations" TO "${nonOwnerRole}"`
      );
      // ADR-026 §3's cross-venue escape hatch revokes EXECUTE from PUBLIC, so a
      // non-owner needs it granted explicitly — the same GRANT whichever change
      // moves the service onto a non-owner role will have to issue.
      await ownerPrisma.$executeRawUnsafe(
        `GRANT EXECUTE ON FUNCTION app_cross_venue_venues(text) TO "${nonOwnerRole}"`
      );
      // findGuestsForVenue and getAllVenueIds set the role before they read.
      await ownerPrisma.$executeRawUnsafe(`GRANT app_reservations TO "${nonOwnerRole}"`);

      const appUrl = new URL(DATABASE_URL!);
      appUrl.username = nonOwnerRole;
      appUrl.password = nonOwnerPassword;
      [appPool, appPrisma] = connect(appUrl.toString());

      venueA = await ownerPrisma.$transaction(async (tx) => {
        const id = randomUUID();
        await tx.$executeRaw`SELECT set_config('app.venue_id', ${id}, true)`;
        const venue = await tx.venue.create({
          data: { id, name: "RLS IT Venue A", slug: `rls-it-a-${id}`, ianaTimezone: "UTC" },
        });
        await tx.guest.create({
          data: { venueId: id, name: "RLS IT Guest A", visitCount: 5, lastVisit: new Date() },
        });
        return venue;
      });
      venueB = await ownerPrisma.$transaction(async (tx) => {
        const id = randomUUID();
        await tx.$executeRaw`SELECT set_config('app.venue_id', ${id}, true)`;
        const venue = await tx.venue.create({
          data: { id, name: "RLS IT Venue B", slug: `rls-it-b-${id}`, ianaTimezone: "UTC" },
        });
        await tx.guest.create({
          data: { venueId: id, name: "RLS IT Guest B", visitCount: 5, lastVisit: new Date() },
        });
        return venue;
      });
    });

    afterAll(async () => {
      await appPrisma.$disconnect();
      await appPool.end();

      if (venueA) {
        await ownerPrisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueA.id}, true)`;
          await tx.guest.deleteMany({ where: { venueId: venueA.id } });
          await tx.venue.delete({ where: { id: venueA.id } });
        });
      }
      if (venueB) {
        await ownerPrisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueB.id}, true)`;
          await tx.guest.deleteMany({ where: { venueId: venueB.id } });
          await tx.venue.delete({ where: { id: venueB.id } });
        });
      }
      // Table-level grants are separate ACL entries from the schema-level
      // USAGE grant -- both must be revoked before DROP ROLE will succeed.
      await ownerPrisma.$executeRawUnsafe(`REVOKE app_reservations FROM "${nonOwnerRole}"`);
      await ownerPrisma.$executeRawUnsafe(
        `REVOKE EXECUTE ON FUNCTION app_cross_venue_venues(text) FROM "${nonOwnerRole}"`
      );
      await ownerPrisma.$executeRawUnsafe(
        `REVOKE SELECT, INSERT ON "venues", "guests", "reservations" FROM "${nonOwnerRole}"`
      );
      await ownerPrisma.$executeRawUnsafe(`REVOKE USAGE ON SCHEMA public FROM "${nonOwnerRole}"`);
      await ownerPrisma.$executeRawUnsafe(`DROP ROLE IF EXISTS "${nonOwnerRole}"`);
      await ownerPrisma.$disconnect();
      await ownerPool.end();

      await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
      await lockClient.end();
    });

    it("baseline: a plain query as the non-owner role with no app.venue_id set sees zero guests (ADR-026 §4 default-deny)", async () => {
      const rows = await appPrisma.guest.findMany({ where: { venueId: venueA.id } });
      expect(rows).toEqual([]);
    });

    it("findGuestsForVenue (the cron's real read path) reads each venue's own guest across MULTIPLE venues", async () => {
      // The #5401 regression: before per-venue setVenueContext, both of these
      // came back empty for a non-owner role -- the cron silently scanning
      // nothing, for every venue.
      const guestsA = await findGuestsForVenue(appPrisma, venueA.id);
      const guestsB = await findGuestsForVenue(appPrisma, venueB.id);

      expect(guestsA.map((g) => g.name)).toEqual(["RLS IT Guest A"]);
      expect(guestsB.map((g) => g.name)).toEqual(["RLS IT Guest B"]);
    });

    it("each venue's scan sees ONLY its own venue, so the loop stays venue-scoped rather than bypassing RLS wholesale", async () => {
      // A blanket BYPASSRLS escape hatch would make every scan able to see
      // every venue's rows, with only the query's own `where` clause standing
      // between them. Per-venue set_config keeps the database itself as the
      // backstop: venue B's id is not visible from inside venue A's
      // transaction at all.
      const leaked = await appPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueA.id}, true)`;
        return tx.guest.findMany({ where: { venueId: venueB.id } });
      });

      expect(leaked).toEqual([]);
    });

    it("getAllVenueIds reads every venue AS A NON-OWNER, through the cross-venue escape hatch (#5369)", async () => {
      // This assertion used to pin the opposite (`toEqual([])`) as a known,
      // documented gap: `venues`' RLS policy is keyed on each row's own `id`
      // (20260919000000_enable_rls_venues), so a query whose whole purpose is
      // to discover those ids has no single `app.venue_id` that would make it
      // correct, and the read worked in production only because the service
      // connects as the table owner (#5369). It now goes through
      // `app_cross_venue_venues()` (ADR-026 §3's chosen mechanism), so it no
      // longer depends on the caller owning the table -- which is what makes
      // the `FORCE ROW LEVEL SECURITY` flip safe for the cron.
      const venueIds = await getAllVenueIds(appPrisma);

      expect(venueIds).toEqual(expect.arrayContaining([venueA.id, venueB.id]));
    });

    it("getAllVenueIds still reads every venue as the owner, so nothing regressed for today's deployed role", async () => {
      const venueIds = await getAllVenueIds(ownerPrisma);

      expect(venueIds).toEqual(expect.arrayContaining([venueA.id, venueB.id]));
    });

    it("set_config(..., true) does not persist past its transaction — a later query on the same pooled connection is back to default-deny", async () => {
      // `is_local = true` gives set_config the same transaction scope as SET
      // LOCAL. If it ever regressed to a session-scoped setting, the next
      // query below would silently keep seeing venue A's guests after
      // reusing that pooled connection.
      await findGuestsForVenue(appPrisma, venueA.id);

      const rows = await appPrisma.guest.findMany({ where: { venueId: venueA.id } });
      expect(rows).toEqual([]);
    });
  }
);
/**
 * Real-Postgres proof of the win-back claim (#8041): the claim, its renewal after the cooldown,
 * the refusal inside it and the release all run through the venue-scoped client (FORCE RLS, the
 * `app_reservations` role) against the real UNIQUE `guest_id`, so the "exactly one of N
 * simultaneous sends wins" guarantee is the database's, not a mock's. Lives in this file because
 * the CI job's suite list is pinned; it takes the shared advisory lock like its siblings.
 */
describe.skipIf(!process.env.DATABASE_URL)("win-back claim (real Postgres)", () => {
  const RACERS = 12;
  const venueId = `winback-it-${randomUUID()}`;
  const now = new Date("2026-11-01T12:00:00Z");
  const at = (ms: number) => new Date(now.getTime() + ms);

  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;
  let scoped: PrismaClient;

  const inVenue = <T>(work: () => Promise<T>) => runWithVenueContext(venueId, work);

  /** A fresh guest in the venue, so no test sees another's row. */
  async function newGuest(): Promise<string> {
    const id = `g-${randomUUID()}`;
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.guest.create({ data: { id, venueId, name: "Win-back IT" } });
    });
    return id;
  }

  const claim = (guestId: string, when: Date) =>
    inVenue(() => claimWinBack(venueId, guestId, when, scoped));

  beforeAll(async () => {
    lockClient = new pg.Client({
      connectionString: process.env.DATABASE_URL!,
    });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [5369]);
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL!,
      max: RACERS + 2,
    });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
    scoped = withVenueScopedQueries(client);
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.venue.create({
        data: {
          id: venueId,
          name: "Win-back IT",
          slug: venueId,
          ianaTimezone: "UTC",
        },
      });
    });
  });

  afterAll(async () => {
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      await tx.guestWinBack.deleteMany({ where: { venueId } });
      await tx.guest.deleteMany({ where: { venueId } });
      await tx.venue.deleteMany({ where: { id: venueId } });
    });
    await client.$disconnect();
    await pool.end();
    await lockClient.query("SELECT pg_advisory_unlock($1)", [5369]);
    await lockClient.end();
  });

  it("lets exactly one of simultaneous first sends claim the guest", async () => {
    const guestId = await newGuest();
    const results = await Promise.all(Array.from({ length: RACERS }, () => claim(guestId, now)));
    expect(results.filter((r) => r.claimed)).toHaveLength(1);
    expect(results.filter((r) => !r.claimed)).toHaveLength(RACERS - 1);
  });

  it("lets exactly one of simultaneous sends after the cooldown renew the claim", async () => {
    const guestId = await newGuest();
    await claim(guestId, now);
    const later = at(WIN_BACK_COOLDOWN_MS + 1000);
    const results = await Promise.all(Array.from({ length: RACERS }, () => claim(guestId, later)));
    expect(results.filter((r) => r.claimed)).toHaveLength(1);
  });

  it("refuses inside the cooldown, reporting an unconfirmed attempt, then a confirmed send", async () => {
    const guestId = await newGuest();
    await claim(guestId, now);
    expect(await claim(guestId, at(1000))).toEqual({
      claimed: false,
      claimedAt: now,
      sentAt: null,
    });

    await inVenue(() => markWinBackSent(venueId, guestId, now, at(500), scoped));
    expect(await claim(guestId, at(2000))).toEqual({
      claimed: false,
      claimedAt: now,
      sentAt: at(500),
    });
    const status = await inVenue(() => winBackStatusFor(venueId, [guestId], scoped));
    expect(status.get(guestId)).toEqual({
      sentAt: at(500),
      attemptedAt: null,
    });
  });

  it("lets a released claim be claimed again at once, and never clears a newer claim", async () => {
    const guestId = await newGuest();
    await claim(guestId, now);
    await inVenue(() => releaseWinBackClaim(venueId, guestId, now, null, scoped));
    expect(await claim(guestId, at(1000))).toEqual({ claimed: true, previousClaimedAt: null });

    // A stale release (for the first claim) must not clear the claim made at +1000.
    await inVenue(() => releaseWinBackClaim(venueId, guestId, now, null, scoped));
    expect(await claim(guestId, at(2000))).toMatchObject({
      claimed: false,
      claimedAt: at(1000),
    });
  });

  it("reads an unconfirmed attempt apart from the earlier confirmed send it renewed over", async () => {
    const guestId = await newGuest();
    await claim(guestId, now);
    await inVenue(() => markWinBackSent(venueId, guestId, now, now, scoped));
    const later = at(WIN_BACK_COOLDOWN_MS);
    expect(await claim(guestId, later)).toEqual({ claimed: true, previousClaimedAt: now });
    const status = await inVenue(() => winBackStatusFor(venueId, [guestId], scoped));
    expect(status.get(guestId)).toEqual({ sentAt: now, attemptedAt: later });
  });

  it("restores an older UNCONFIRMED attempt when the renewal is rejected, instead of erasing it", async () => {
    const guestId = await newGuest();
    await claim(guestId, now); // T0 ends ambiguously: claimed, never marked sent
    const later = at(WIN_BACK_COOLDOWN_MS + 1000);
    const renewal = await claim(guestId, later);
    expect(renewal).toEqual({ claimed: true, previousClaimedAt: now });

    await inVenue(() => releaseWinBackClaim(venueId, guestId, later, now, scoped));

    const status = await inVenue(() => winBackStatusFor(venueId, [guestId], scoped));
    expect(status.get(guestId)).toEqual({ sentAt: null, attemptedAt: now });
    // The cooldown is over, so the guest can be claimed again.
    expect(await claim(guestId, at(WIN_BACK_COOLDOWN_MS + 2000))).toMatchObject({
      claimed: true,
      previousClaimedAt: now,
    });
  });
});
