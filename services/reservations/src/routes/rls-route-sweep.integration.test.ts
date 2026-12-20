import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { jwtVerify } from "jose";
import { MIGRATIONS_DIR, parseRlsDeclarations } from "../services/rls-force-coverage.js";
import {
  FIXTURES as STAFF_FIXTURES,
  asAdmin,
  asMember,
  expectBroken,
  expectDenied,
  inWindowDate,
  type SweepContext,
} from "./rls-route-sweep.fixtures.js";
import { PUBLIC_FIXTURES } from "./rls-route-sweep.fixtures-public.js";

const FIXTURES = { ...STAFF_FIXTURES, ...PUBLIC_FIXTURES };

/**
 * Issue #5369, PR 2/2: the route-sweep integration suite. PR 1 (merged, #5716)
 * added the `RLS_CONTEXT_MODE` tripwire and `RLS_MODELS`; this suite is the
 * first thing that actually exercises it end to end, against a real
 * `buildApp()` connected as the app's OWN owning role (never a probe role —
 * see `rls-owner-enforcement.integration.test.ts`'s module doc for why that
 * distinction is load-bearing).
 *
 * Shares `pg_advisory_lock(5369)` with the two sibling real-Postgres suites
 * (`rls-owner-enforcement.integration.test.ts`,
 * `rls-isolation.integration.test.ts`, `../services/lapsed-guest-cron.rls.integration.test.ts`)
 * — all four toggle or observe `FORCE ROW LEVEL SECURITY`, which is per-table
 * cluster state visible to every connection, and vitest runs test files in
 * parallel workers.
 *
 * Requires a real, migrated Postgres at `DATABASE_URL` whose owning role is a
 * plain non-superuser (the shape DigitalOcean Managed Postgres gives us in
 * production) — see the sibling suites' doc comments for how to provision
 * one locally. Skips loudly (`describe.skipIf`) when `DATABASE_URL` is unset.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;
const RLS_TABLES = [
  "venues",
  "floor_plans",
  "tables",
  "guests",
  "reservations",
  "deposits",
  "waitlist_entries",
  "weekly_schedules",
  "weekly_schedule_services",
  "date_exceptions",
  "availability_blocks",
  "availability_block_tables",
] as const;

/**
 * Every sweep venue is open 09:00–23:00 UTC every day, so the booking gate
 * (#7504) admits the fixtures' 18:00–20:00 holds and bookings. A venue with no
 * hours offers guests nothing and refuses online holds.
 */
const SWEEP_OPERATING_HOURS = JSON.stringify(
  Object.fromEntries(
    ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [
      day,
      { open: "09:00", close: "23:00" },
    ])
  )
);
const INSERT_SWEEP_VENUE = `INSERT INTO venues (id, name, slug, iana_timezone, operating_hours, updated_at)
  VALUES ($1, $2, $3, 'UTC', $4::jsonb, now())`;

const declaredForce = parseRlsDeclarations(
  readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readFileSync(join(MIGRATIONS_DIR, entry.name, "migration.sql"), "utf8"))
).forced;

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

/** The one non-admin identity every fixture's "member" leg authenticates as. */
const MEMBER_SUB = "auth0|rls-sweep-member";
/**
 * The hardcoded sub `x-auth-bypass` assigns (`packages/auth/src/fastify/plugin.ts`) —
 * every fixture's "admin" leg authenticates as this identity, so it doubles
 * as the diner sub for the `/reservations/me` fixture (#5369 PR 6).
 */
const ADMIN_SUB = "auth0|user-123";
/** A second diner, never the caller of any fixture — proves `/me` never leaks another diner's booking. */
const OTHER_DINER_SUB = "auth0|rls-sweep-other-diner";
/** The diner-owner identity for the `/reservations/:id` sweep's owner leg (#5369 PR 7). */
const DINER_A_SUB = "auth0|rls-sweep-diner-a";
/** `reservationA`'s `guestEmail` — shared with the seed insert below and `ctx.reservationAGuestEmail`. */
const RESERVATION_A_GUEST_EMAIL = "rls-sweep-guest-a@example.com";
const MEMBER_JWT_PAYLOAD = {
  sub: MEMBER_SUB,
  iss: "https://test.auth0.com/",
  aud: "https://api.example.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  iat: Math.floor(Date.now() / 1000),
  email: "rls-sweep-member@example.com",
  // #5369 PR 7: needed so the new `/reservations/:id` non-owner-member-denial
  // leg resolves a real identity (403, ownership mismatch) rather than 401
  // (unresolvable identity, `resolveCurrentUserEmail`'s fail-closed default)
  // — no other resolver in this service reads `emailVerified` (grep confirms
  // `reservation-owner.ts` is the only consumer), so this cannot change the
  // outcome of any other fixture in this sweep.
  email_verified: true,
  permissions: [] as string[],
};
/** Matched by `DINER_A_HEADERS` — a genuine, non-admin, non-staff owner of `reservationA`. */
const DINER_A_JWT_PAYLOAD = {
  sub: DINER_A_SUB,
  iss: "https://test.auth0.com/",
  aud: "https://api.example.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  iat: Math.floor(Date.now() / 1000),
  email: RESERVATION_A_GUEST_EMAIL,
  email_verified: true,
  permissions: [] as string[],
};

describe.skipIf(!DATABASE_URL)("RLS route sweep (#5369 PR 2)", () => {
  let lockClient: pg.Client;
  let seedClient: pg.Client;
  let app: FastifyInstance;
  let ctx: SweepContext;

  async function setForce(on: boolean): Promise<void> {
    for (const table of RLS_TABLES) {
      await seedClient.query(
        `ALTER TABLE "${table}" ${on ? "FORCE" : "NO FORCE"} ROW LEVEL SECURITY`
      );
    }
  }

  /** Owner writes under FORCE pass only when app.venue_id matches the row. */
  async function withOwnerVenue(venueId: string, work: () => Promise<void>): Promise<void> {
    await seedClient.query("BEGIN");
    try {
      await seedClient.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      await work();
      await seedClient.query("COMMIT");
    } catch (error) {
      await seedClient.query("ROLLBACK");
      throw error;
    }
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    // A dedicated, non-venue-scoped connection for seeding and FORCE — bypasses
    // the app's own `withVenueScopedQueries` tripwire entirely, matching
    // `rls-isolation.integration.test.ts`'s `ownerPrisma`/`app` pattern.
    seedClient = new pg.Client({ connectionString: DATABASE_URL });
    await seedClient.connect();

    const venueAId = `rls-sweep-venue-a-${randomUUID()}`;
    const venueBId = `rls-sweep-venue-b-${randomUUID()}`;
    const venueCId = `rls-sweep-venue-c-${randomUUID()}`;
    const venueASlug = `rls-sweep-a-${randomUUID()}`;
    const venueBSlug = `rls-sweep-b-${randomUUID()}`;
    const venueCSlug = `rls-sweep-c-${randomUUID()}`;

    // The seven venue tables are forced, so each venue's rows are inserted
    // with app.venue_id set to that venue. venue_memberships and
    // reservation_holds are not forced; they are inserted after the venues
    // they reference have committed.
    await withOwnerVenue(venueAId, async () => {
      await seedClient.query(INSERT_SWEEP_VENUE, [
        venueAId,
        "RLS Sweep Venue A",
        venueASlug,
        SWEEP_OPERATING_HOURS,
      ]);
    });
    await withOwnerVenue(venueBId, async () => {
      await seedClient.query(INSERT_SWEEP_VENUE, [
        venueBId,
        "RLS Sweep Venue B",
        venueBSlug,
        SWEEP_OPERATING_HOURS,
      ]);
    });
    // #5369 PR 6: a second venue the member belongs to, so the item-1 fixture
    // can prove `listForMember`'s fan-out returns EVERY venue the member is a
    // member of, not just one. Deliberately not `venueB` — many other
    // fixtures in this sweep rely on `memberSub` staying a non-member of it.
    await withOwnerVenue(venueCId, async () => {
      await seedClient.query(INSERT_SWEEP_VENUE, [
        venueCId,
        "RLS Sweep Venue C",
        venueCSlug,
        SWEEP_OPERATING_HOURS,
      ]);
    });
    // 'manager' in venue A: PATCH /venues/:id is a Manager-only config write
    // (#7509), and its member leg must still prove the own-venue write lands.
    await seedClient.query(
      `INSERT INTO venue_memberships (id, user_sub, venue_id, role, updated_at)
       VALUES ($1, $2, $3, 'manager', now())`,
      [`rls-sweep-membership-${randomUUID()}`, MEMBER_SUB, venueAId]
    );
    await seedClient.query(
      `INSERT INTO venue_memberships (id, user_sub, venue_id, role, updated_at)
       VALUES ($1, $2, $3, 'staff', now())`,
      [`rls-sweep-membership-c-${randomUUID()}`, MEMBER_SUB, venueCId]
    );

    const tableAId = `rls-sweep-table-a-${randomUUID()}`;
    const tableBId = `rls-sweep-table-b-${randomUUID()}`;
    const guestAId = `rls-sweep-guest-a-${randomUUID()}`;
    const guestBId = `rls-sweep-guest-b-${randomUUID()}`;
    const floorPlanAId = `rls-sweep-fp-a-${randomUUID()}`;
    const floorPlanBId = `rls-sweep-fp-b-${randomUUID()}`;
    const reservationAId = `rls-sweep-res-a-${randomUUID()}`;
    const reservationBId = `rls-sweep-res-b-${randomUUID()}`;
    // #5369 PR 6: the diner-scoped `/reservations/me` fixture's own rows —
    // two booked by the admin-bypass identity (one per venue, proving the
    // per-venue fan-out spans both), one booked by a different diner.
    const reservationMineAId = `rls-sweep-res-mine-a-${randomUUID()}`;
    const reservationMineBId = `rls-sweep-res-mine-b-${randomUUID()}`;
    const reservationOtherUserId = `rls-sweep-res-other-${randomUUID()}`;
    const waitlistAId = `rls-sweep-wl-a-${randomUUID()}`;
    const waitlistBId = `rls-sweep-wl-b-${randomUUID()}`;
    // Dedicated row for the "seat" fixture (#5369 PR 3): the item-7
    // WAITLIST_EXPIRY non-HTTP test expires `waitlistA` (seeded `notified`,
    // since expire only moves notified -> expired) in its own call, so a fixture that mutates the same row (even one
    // that today 404s before ever reaching the DB, per the tripwire) is a
    // latent coupling — the moment item-2's fix makes `seat` actually write,
    // it would flip a status a different test depends on. Seat gets its own
    // row instead.
    const waitlistSeatTargetId = `rls-sweep-wl-seat-${randomUUID()}`;
    const depositAId = `rls-sweep-dep-a-${randomUUID()}`;
    const holdAId = `rls-sweep-hold-a-${randomUUID()}`;
    const holdASessionId = `rls-sweep-session-${randomUUID()}`;
    const reservationAGuestEmail = RESERVATION_A_GUEST_EMAIL;
    // #5369 PR 8: a dedicated reservation + deposit pair for the Stripe
    // webhook's item-4 "ok" fixture (`depositA` above carries no PaymentIntent
    // id and is item-6's own — deliberately not shared with it). A `pending`
    // status + a real `stripe_payment_intent_id` lets `holdIfPending` run its
    // whole DB-only transition (no live Stripe call needed) and actually
    // observe the deposit moving to `held` under the resolved venue's context.
    const reservationForWebhookId = `rls-sweep-res-webhook-a-${randomUUID()}`;
    const depositWithPiAId = `rls-sweep-dep-pi-a-${randomUUID()}`;
    const depositWithPiAPaymentIntentId = `pi_rls_sweep_${randomUUID()}`;

    await withOwnerVenue(venueAId, async () => {
      await seedClient.query(
        `INSERT INTO tables (id, venue_id, name, capacity, min_covers, updated_at)
         VALUES ($1, $2, 'RLS Sweep Table A', 4, 1, now())`,
        [tableAId, venueAId]
      );
      await seedClient.query(
        `INSERT INTO guests (id, venue_id, name, updated_at) VALUES ($1, $2, 'RLS Sweep Guest A', now())`,
        [guestAId, venueAId]
      );
      await seedClient.query(
        `INSERT INTO floor_plans (id, venue_id, name, is_active, layout_json, updated_at)
         VALUES ($1, $2, 'RLS Sweep Floor Plan A', true, '{}'::jsonb, now())`,
        [floorPlanAId, venueAId]
      );
      await seedClient.query(
        `INSERT INTO reservations
           (id, venue_id, table_id, guest_id, guest_email, date, start_time, end_time, party_size, updated_at)
         VALUES ($1, $2, $3, $4, $5, '2026-10-01', '2026-10-01T18:00:00Z', '2026-10-01T20:00:00Z', 2, now())`,
        [reservationAId, venueAId, tableAId, guestAId, reservationAGuestEmail]
      );
      await seedClient.query(
        `INSERT INTO reservations
           (id, venue_id, table_id, user_id, guest_email, date, start_time, end_time, party_size, updated_at)
         VALUES ($1, $2, $3, $4, 'rls-sweep-mine-a@example.com', '2026-11-01', '2026-11-01T18:00:00Z', '2026-11-01T20:00:00Z', 2, now())`,
        [reservationMineAId, venueAId, tableAId, ADMIN_SUB]
      );
      await seedClient.query(
        `INSERT INTO reservations
           (id, venue_id, table_id, user_id, guest_email, date, start_time, end_time, party_size, updated_at)
         VALUES ($1, $2, $3, $4, 'rls-sweep-other-diner@example.com', '2026-11-03', '2026-11-03T18:00:00Z', '2026-11-03T20:00:00Z', 2, now())`,
        [reservationOtherUserId, venueAId, tableAId, OTHER_DINER_SUB]
      );
      await seedClient.query(
        `INSERT INTO waitlist_entries
           (id, venue_id, party_size, guest_name, guest_phone, position, estimated_wait_minutes, status, notified_at, expires_at, updated_at)
         VALUES ($1, $2, 2, 'RLS Sweep Waitlist A', '+15550000001', 1, 10, 'notified', now(), now() + interval '5 minutes', now())`,
        [waitlistAId, venueAId]
      );
      await seedClient.query(
        `INSERT INTO waitlist_entries
           (id, venue_id, party_size, guest_name, guest_phone, position, estimated_wait_minutes, updated_at)
         VALUES ($1, $2, 2, 'RLS Sweep Waitlist Seat Target', '+15550000003', 1, 10, now())`,
        [waitlistSeatTargetId, venueAId]
      );
      await seedClient.query(
        `INSERT INTO deposits (id, reservation_id, amount_cents, currency, updated_at)
         VALUES ($1, $2, 5000, 'usd', now())`,
        [depositAId, reservationAId]
      );
      await seedClient.query(
        `INSERT INTO reservations
           (id, venue_id, table_id, guest_email, date, start_time, end_time, party_size, updated_at)
         VALUES ($1, $2, $3, 'rls-sweep-webhook@example.com', '2026-10-05', '2026-10-05T18:00:00Z', '2026-10-05T20:00:00Z', 2, now())`,
        [reservationForWebhookId, venueAId, tableAId]
      );
      await seedClient.query(
        `INSERT INTO deposits (id, reservation_id, amount_cents, currency, status, stripe_payment_intent_id, updated_at)
         VALUES ($1, $2, 5000, 'usd', 'pending', $3, now())`,
        [depositWithPiAId, reservationForWebhookId, depositWithPiAPaymentIntentId]
      );
    });
    await withOwnerVenue(venueBId, async () => {
      await seedClient.query(
        `INSERT INTO tables (id, venue_id, name, capacity, min_covers, updated_at)
         VALUES ($1, $2, 'RLS Sweep Table B', 4, 1, now())`,
        [tableBId, venueBId]
      );
      await seedClient.query(
        `INSERT INTO guests (id, venue_id, name, updated_at) VALUES ($1, $2, 'RLS Sweep Guest B', now())`,
        [guestBId, venueBId]
      );
      await seedClient.query(
        `INSERT INTO floor_plans (id, venue_id, name, is_active, layout_json, updated_at)
         VALUES ($1, $2, 'RLS Sweep Floor Plan B', true, '{}'::jsonb, now())`,
        [floorPlanBId, venueBId]
      );
      await seedClient.query(
        `INSERT INTO reservations
           (id, venue_id, table_id, guest_id, guest_email, date, start_time, end_time, party_size, updated_at)
         VALUES ($1, $2, $3, $4, 'rls-sweep-guest-b@example.com', '2026-10-01', '2026-10-01T18:00:00Z', '2026-10-01T20:00:00Z', 2, now())`,
        [reservationBId, venueBId, tableBId, guestBId]
      );
      await seedClient.query(
        `INSERT INTO reservations
           (id, venue_id, table_id, user_id, guest_email, date, start_time, end_time, party_size, updated_at)
         VALUES ($1, $2, $3, $4, 'rls-sweep-mine-b@example.com', '2026-11-02', '2026-11-02T18:00:00Z', '2026-11-02T20:00:00Z', 2, now())`,
        [reservationMineBId, venueBId, tableBId, ADMIN_SUB]
      );
      await seedClient.query(
        `INSERT INTO waitlist_entries
           (id, venue_id, party_size, guest_name, guest_phone, position, estimated_wait_minutes, updated_at)
         VALUES ($1, $2, 2, 'RLS Sweep Waitlist B', '+15550000002', 1, 10, now())`,
        [waitlistBId, venueBId]
      );
    });
    // Confirming a hold re-checks the booking window (ADR-037 gate 2), so the seeded hold sits
    // inside it, on a day no other fixture books (inWindowDate is 4, 8, 9, 10, 12 and 15).
    const holdDate = inWindowDate(6);
    await seedClient.query(
      `INSERT INTO reservation_holds
         (id, venue_id, table_id, date, start_time, end_time, party_size, session_id, expires_at)
       VALUES ($1, $2, $3, $5::text::date, ($5::text || 'T18:00:00Z')::timestamptz, ($5::text || 'T19:00:00Z')::timestamptz, 2, $4, now() + interval '10 minutes')`,
      [holdAId, venueAId, tableAId, holdASessionId, holdDate]
    );

    ctx = {
      app: undefined as unknown as FastifyInstance,
      memberSub: MEMBER_SUB,
      venueA: { id: venueAId, slug: venueASlug },
      venueB: { id: venueBId, slug: venueBSlug },
      venueC: { id: venueCId },
      tableA: tableAId,
      tableB: tableBId,
      guestA: guestAId,
      guestB: guestBId,
      floorPlanA: floorPlanAId,
      floorPlanB: floorPlanBId,
      reservationA: reservationAId,
      reservationB: reservationBId,
      reservationAGuestEmail,
      reservationMineA: reservationMineAId,
      reservationMineB: reservationMineBId,
      reservationOtherUser: reservationOtherUserId,
      waitlistA: waitlistAId,
      waitlistB: waitlistBId,
      waitlistSeatTarget: waitlistSeatTargetId,
      depositA: depositAId,
      depositWithPiA: depositWithPiAId,
      depositWithPiAPaymentIntentId,
      holdA: holdAId,
      holdSessionId: holdASessionId,
      lastRlsErrorName: null,
    };

    // FORCE goes on AFTER seeding: owner-side seed writes are themselves
    // subject to RLS once FORCE is set (rls-isolation.integration.test.ts's
    // module doc has the identical ordering note).
    await setForce(true);

    process.env.NODE_ENV = "test";
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_rls_sweep_test_secret";
    process.env.RLS_CONTEXT_MODE = "throw";

    const { buildApp } = await import("../app.js");
    // A configured email adapter whose Resend client accepts and drops every send: no network,
    // but win-back (which refuses to report "sent" when email is unconfigured, #8041) reaches
    // its claim and its sent-time write under FORCE RLS, as every other route reaches its own.
    const { NotificationDispatcher, ResendNotificationAdapter } =
      await import("../notifications/index.js");
    const acceptingResend = {
      emails: { send: () => Promise.resolve({ data: { id: "sweep" }, error: null }) },
    };
    const notificationPort = new NotificationDispatcher({
      emailAdapter: new ResendNotificationAdapter({
        resend: acceptingResend,
        fromAddress: "sweep@example.invalid",
        manageBaseUrl: "https://sweep.example.invalid",
        publicApiBaseUrl: "https://api.sweep.example.invalid",
      }),
      smsAdapter: null,
      smsManageBaseUrl: "https://sweep.example.invalid",
    });
    app = await buildApp({ logger: false, notificationPort });

    // Captures the RAW thrown error's name for `expectBroken` — the response
    // BODY alone can't distinguish `RlsUnscopedQueryError` from any other
    // uncaught error, since `classify-error.ts`'s generic fallback attaches
    // no `extensions` for either. Must register before `app.ready()`;
    // `inject()` (rls-route-sweep.fixtures.ts) resets `ctx.lastRlsErrorName`
    // to `null` before every call, so a fixture with nothing to report reads
    // that reset value, never a stale one from an earlier request.
    app.addHook("onError", async (_request, _reply, error) => {
      ctx.lastRlsErrorName = error.name;
    });

    await app.ready();
    ctx.app = app;

    // #5369 PR 7: the `/reservations/:id` diner-owner leg needs a SECOND
    // non-admin identity distinct from `MEMBER_JWT_PAYLOAD` — dispatch on the
    // raw bearer token (`plugin.ts` strips "Bearer " before calling
    // `jwtVerify`), matching `DINER_A_HEADERS`'s token to `DINER_A_JWT_PAYLOAD`
    // and defaulting every other token (i.e. `MEMBER_HEADERS`'s) to the
    // existing member payload, so every fixture predating this PR is unaffected.
    vi.mocked(jwtVerify).mockImplementation(
      async (token) =>
        ({
          payload: token === "diner-a-token" ? DINER_A_JWT_PAYLOAD : MEMBER_JWT_PAYLOAD,
          protectedHeader: { alg: "RS256" },
        }) as never
    );
  }, 30_000);

  afterAll(async () => {
    delete process.env.RLS_CONTEXT_MODE;
    await app?.close();

    // Restore whatever the migrations declare (mirrors the sibling suites):
    // never leave a hardcoded NO FORCE that would silently undo a real
    // migration's FORCE flip on the target database.
    await setForce(declaredForce.has("venues"));

    await seedClient.query("DELETE FROM venue_memberships WHERE user_sub = $1", [MEMBER_SUB]);
    // By the OWNING reservation's venue, not a fixed list of deposit ids:
    // `depositWithPiA` (#5369 PR 8, the Stripe webhook item-4 fixture) sits on
    // its own dedicated reservation (still under venue A), and the `POST
    // /api/v1/deposits` item-6 fixture (#5369 PR 7) creates a THIRD, unseeded
    // deposit against `reservationB` live during the run — a fixed
    // `[depositA, depositWithPiA]` id list misses that one and leaves it
    // referencing a row the `reservations` delete below is about to remove,
    // violating `deposits_reservation_id_fkey`. Every reservation in this
    // sweep is created under venue A or B (seeded or disposable), so scoping
    // by their venue catches every deposit regardless of which fixture
    // created it.
    await seedClient.query("DELETE FROM reservation_holds WHERE venue_id = ANY($1)", [
      [ctx.venueA.id, ctx.venueB.id],
    ]);
    for (const venueId of [ctx.venueA.id, ctx.venueB.id]) {
      await withOwnerVenue(venueId, async () => {
        await seedClient.query(
          "DELETE FROM deposits WHERE reservation_id IN (SELECT id FROM reservations WHERE venue_id = $1)",
          [venueId]
        );
        await seedClient.query("DELETE FROM waitlist_entries WHERE venue_id = $1", [venueId]);
        await seedClient.query("DELETE FROM reservations WHERE venue_id = $1", [venueId]);
        await seedClient.query("DELETE FROM guests WHERE venue_id = $1", [venueId]);
        await seedClient.query("DELETE FROM tables WHERE venue_id = $1", [venueId]);
        await seedClient.query("DELETE FROM floor_plans WHERE venue_id = $1", [venueId]);
        // Menus cascade to sections and items; the menu fixtures seed through the API.
        await seedClient.query("DELETE FROM menus WHERE venue_id = $1", [venueId]);
        await seedClient.query("DELETE FROM venues WHERE id = $1", [venueId]);
      });
    }
    await withOwnerVenue(ctx.venueC.id, async () => {
      // The availability and closure fixtures write rows to venue C.
      for (const table of [
        "closure_outcomes",
        "availability_block_tables",
        "availability_blocks",
        "date_exceptions",
        "date_rule_tables",
        "date_rules",
        "availability_changes",
        "weekly_schedule_services",
        "weekly_schedules",
        "schedule_assignments",
        "schedule_services",
        "schedules",
        "venue_services",
      ]) {
        await seedClient.query(`DELETE FROM ${table} WHERE venue_id = $1`, [ctx.venueC.id]);
      }
      await seedClient.query("DELETE FROM venues WHERE id = $1", [ctx.venueC.id]);
    });

    await seedClient.end();
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  }, 30_000);

  // The two-way fixture completeness checks (every route has a fixture, every
  // fixture names a live route) moved to venue-scope-coverage.test.ts, which
  // runs them with no database on every test job.

  for (const [routeKey, fixture] of Object.entries(FIXTURES)) {
    it(`[${fixture.kind}${fixture.blocker ? `/${fixture.blocker}` : ""}] ${routeKey}`, async () => {
      await fixture.run(ctx);
    });
  }

  /**
   * The UNSCOPED `cross-venue fan-out` routes (tables, reservations,
   * floor-plans lists and the table/reservation creates) are not declared
   * through `venueScoped`, so their RLS context comes from an explicit
   * `runWithVenueContext` around the handler when a venue is named (it used
   * to come from the global hook). The fixtures above check status codes
   * only; these prove the RIGHT ROWS come back under FORCE RLS as the
   * non-superuser owner role: a venue-A caller sees venue A's rows, never
   * venue B's.
   */
  describe("UNSCOPED fan-out routes return the right rows", () => {
    const idsOf = (body: string): string[] =>
      (JSON.parse(body) as { data: Array<{ id: string }> }).data.map((row) => row.id);

    const lists = [
      {
        name: "tables",
        url: (venueId: string) => `/api/v1/tables?venueId=${venueId}&limit=100`,
        rowA: () => ctx.tableA,
        rowB: () => ctx.tableB,
      },
      {
        name: "reservations",
        url: (venueId: string) => `/api/v1/reservations?venueId=${venueId}&limit=100`,
        rowA: () => ctx.reservationA,
        rowB: () => ctx.reservationB,
      },
      {
        name: "floor-plans",
        url: (venueId: string) => `/api/v1/floor-plans?venueId=${venueId}&limit=100`,
        rowA: () => ctx.floorPlanA,
        rowB: () => ctx.floorPlanB,
      },
    ];

    for (const list of lists) {
      it(`GET ${list.name}: admin with a venueId sees only that venue's rows`, async () => {
        const forA = await asAdmin(ctx, { method: "GET", url: list.url(ctx.venueA.id) });
        expect(forA.statusCode, forA.body).toBe(200);
        expect(idsOf(forA.body)).toContain(list.rowA());
        expect(idsOf(forA.body)).not.toContain(list.rowB());

        const forB = await asAdmin(ctx, { method: "GET", url: list.url(ctx.venueB.id) });
        expect(forB.statusCode, forB.body).toBe(200);
        expect(idsOf(forB.body)).toContain(list.rowB());
        expect(idsOf(forB.body)).not.toContain(list.rowA());
      });

      it(`GET ${list.name}: member sees their own venue's rows, is denied another's`, async () => {
        const own = await asMember(ctx, { method: "GET", url: list.url(ctx.venueA.id) });
        expect(own.statusCode, own.body).toBe(200);
        expect(idsOf(own.body)).toContain(list.rowA());
        expect(idsOf(own.body)).not.toContain(list.rowB());

        const other = await asMember(ctx, { method: "GET", url: list.url(ctx.venueB.id) });
        if (list.name === "floor-plans") {
          // No requireVenueAccess here: a member is filtered to their venues.
          expect(other.statusCode, other.body).toBe(200);
          expect(idsOf(other.body)).not.toContain(list.rowB());
        } else {
          expectDenied(other, `member venue B ${list.name}`);
        }
      });

      it(`GET ${list.name}: admin with no venue runs with no context (tripwire)`, async () => {
        expectBroken(
          await asAdmin(ctx, { method: "GET", url: `/api/v1/${list.name}` }),
          `admin, no venueId ${list.name}`,
          ctx
        );
      });
    }

    it("POST tables: the created row lands in the named venue and is readable there", async () => {
      const create = await asAdmin(ctx, {
        method: "POST",
        url: "/api/v1/tables",
        payload: { name: `RLS Fan-out Table ${randomUUID()}`, capacity: 2, venueId: ctx.venueB.id },
      });
      expect(create.statusCode, create.body).toBeLessThan(300);
      const created = (JSON.parse(create.body) as { data: { id: string; venueId: string } }).data;
      expect(created.venueId).toBe(ctx.venueB.id);

      const forB = await asAdmin(ctx, {
        method: "GET",
        url: `/api/v1/tables?venueId=${ctx.venueB.id}&limit=100`,
      });
      expect(idsOf(forB.body)).toContain(created.id);
      const forA = await asAdmin(ctx, {
        method: "GET",
        url: `/api/v1/tables?venueId=${ctx.venueA.id}&limit=100`,
      });
      expect(idsOf(forA.body)).not.toContain(created.id);
    });

    it("POST reservations: a member's create lands in their venue and is readable there", async () => {
      const table = await asAdmin(ctx, {
        method: "POST",
        url: "/api/v1/tables",
        payload: {
          name: `RLS Fan-out Res Table ${randomUUID()}`,
          capacity: 4,
          venueId: ctx.venueA.id,
        },
      });
      const tableId = (JSON.parse(table.body) as { data: { id: string } }).data.id;
      const create = await asMember(ctx, {
        method: "POST",
        url: "/api/v1/reservations",
        payload: {
          date: "2026-10-20",
          startTime: "2026-10-20T18:00:00Z",
          endTime: "2026-10-20T20:00:00Z",
          partySize: 2,
          tableId,
          venueId: ctx.venueA.id,
          guestName: "RLS Fan-out Guest",
          guestEmail: `rls-fan-out-${randomUUID()}@example.com`,
        },
      });
      expect(create.statusCode, create.body).toBe(201);
      const created = (JSON.parse(create.body) as { data: { id: string; venueId: string } }).data;
      expect(created.venueId).toBe(ctx.venueA.id);

      const forA = await asAdmin(ctx, {
        method: "GET",
        url: `/api/v1/reservations?venueId=${ctx.venueA.id}&limit=100`,
      });
      expect(idsOf(forA.body)).toContain(created.id);
      const forB = await asAdmin(ctx, {
        method: "GET",
        url: `/api/v1/reservations?venueId=${ctx.venueB.id}&limit=100`,
      });
      expect(idsOf(forB.body)).not.toContain(created.id);
    });
  });

  /**
   * ADR-026 §3.3 item 7's other two shapes: neither goes through
   * `buildApp()`'s HTTP surface, so neither is (or could be) a `FIXTURES`
   * entry above — the drift guard only ever sees Fastify routes. Both are
   * exercised by calling the SAME production composition functions `app.ts`
   * wires up (`createReservationJobHandlers`, `getAllVenueIds`,
   * `findGuestsForVenue`), not a re-implementation of their internals.
   */
  describe("non-HTTP entry points", () => {
    it("[ok] WAITLIST_EXPIRY job handler expires the entry when the payload carries venueId (item-7, fixed half)", async () => {
      const { createReservationJobHandlers } = await import("../services/job-worker.js");
      const { waitlistService } = await import("../services/waitlist.js");
      const { JOB_TYPES } = await import("../jobs/index.js");

      // `app.ts`'s real wiring is `handleWaitlistExpiry: (input) =>
      // waitlistNotifier.handleExpiry(input)`, and `handleExpiry`'s own first
      // line is `await expireEntry(input.waitlistEntryId)` — i.e.
      // `waitlistService.expire(id)`. That call is the one this test
      // isolates; the SMS/scheduler half of the notifier that runs AFTER a
      // successful expire is exercised by `waitlist-notifier.test.ts`, not
      // here. A job worker consumer has no HTTP request, so it is
      // `handleWaitlistExpiryJob`'s own `runWithVenueContext(payload.venueId,
      // …)` wrap — not any request middleware — that has to make
      // `waitlistService.expire`'s `prisma.waitlistEntry.update` resolve a
      // venue context at all.
      const handlers = createReservationJobHandlers({
        getReservation: async () => null,
        getVenue: async () => null,
        dispatcher: { sendBookingReminder: async () => undefined },
        generateManageToken: () => "unused",
        handleWaitlistExpiry: (input) =>
          waitlistService.expire(input.waitlistEntryId).then(() => undefined),
        logger: { warn: () => undefined },
      });

      // Correct payload: notifyTableReady (waitlist-notifier.ts) enqueues
      // venueId alongside waitlistEntryId, so the handler wraps the whole
      // body in runWithVenueContext(payload.venueId, …) before calling
      // waitlistService.expire.
      await handlers[JOB_TYPES.WAITLIST_EXPIRY]!(
        { waitlistEntryId: ctx.waitlistA, venueId: ctx.venueA.id },
        { updateData: async () => undefined, isFinalAttempt: true }
      );

      // Read it back through the SAME production scoping helper the app
      // itself uses (`runWithVenueContext` + the wrapped `prisma` export),
      // not `seedClient` — FORCE is on for the whole suite, so `seedClient`
      // (connected as the table OWNER, with no `app.venue_id` of its own) is
      // itself subject to RLS here and would see zero rows regardless of
      // what this test is proving.
      const { prisma } = await import("../services/database.js");
      const { runWithVenueContext } = await import("../services/venue-context-store.js");
      const entry = await runWithVenueContext(ctx.venueA.id, () =>
        prisma.waitlistEntry.findUnique({ where: { id: ctx.waitlistA } })
      );
      expect(
        entry?.status,
        "item-7: the venue-context wrap should let waitlistService.expire's update through, expiring the row"
      ).toBe("expired");
    });

    it("[ok] BOOKING_REMINDER / DAY_OF_REMINDER job handler is correctly venue-scoped (item-7, fixed half)", async () => {
      const { createReservationJobHandlers } = await import("../services/job-worker.js");
      const { reservationService } = await import("../services/reservation.js");
      const { venueService } = await import("../services/venue.js");
      const { JOB_TYPES } = await import("../jobs/index.js");

      const sendBookingReminder = vi.fn().mockResolvedValue(undefined);
      const handlers = createReservationJobHandlers({
        getReservation: (id) => reservationService.getById(id),
        getVenue: (id) => venueService.getById(id),
        dispatcher: { sendBookingReminder },
        generateManageToken: () => "fake-manage-token",
        handleWaitlistExpiry: async () => undefined,
        logger: { warn: () => undefined },
      });

      // Correct payload: `deliverReminder` wraps its whole body in
      // `runWithVenueContext(payload.venueId, …)`, so both RLS-scoped reads
      // resolve and the reminder dispatches.
      await handlers[JOB_TYPES.BOOKING_REMINDER]!(
        {
          reservationId: ctx.reservationA,
          venueId: ctx.venueA.id,
        },
        { updateData: async () => undefined, isFinalAttempt: true }
      );
      expect(sendBookingReminder).toHaveBeenCalledTimes(1);

      // Mismatched payload (the shape a corrupted/forged job would take): venue
      // B's context makes venue A's reservation invisible under RLS, so
      // `getReservation` resolves null and the handler no-ops — no dispatch,
      // no throw. This is the correct behavior a background job with no
      // request boundary still needs.
      sendBookingReminder.mockClear();
      await handlers[JOB_TYPES.DAY_OF_REMINDER]!(
        {
          reservationId: ctx.reservationA,
          venueId: ctx.venueB.id,
        },
        { updateData: async () => undefined, isFinalAttempt: true }
      );
      expect(sendBookingReminder).not.toHaveBeenCalled();
    });

    it("[ok] lapsed-guest cron (getAllVenueIds / findGuestsForVenue) runs without tripping the tripwire", async () => {
      // Full cross-tenant proof (guest qualification, reservation history)
      // lives in `lapsed-guest-cron.rls.integration.test.ts` — this only
      // confirms both functions this sweep's seeded venues actually reach
      // run clean under `RLS_CONTEXT_MODE=throw`, since a cron has no HTTP
      // request either.
      const { getAllVenueIds, findGuestsForVenue } =
        await import("../services/lapsed-guest-cron.js");
      const { prisma } = await import("../services/database.js");

      const venueIds = await getAllVenueIds(prisma);
      expect(venueIds).toEqual(expect.arrayContaining([ctx.venueA.id, ctx.venueB.id]));

      const guestsForA = await findGuestsForVenue(prisma, ctx.venueA.id);
      expect(Array.isArray(guestsForA)).toBe(true);
    });
  });
});
