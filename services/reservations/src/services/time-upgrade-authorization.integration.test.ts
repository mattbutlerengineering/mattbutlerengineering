import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * Real-Postgres proof for reservation_time_upgrade_authorizations (#13118):
 * - RLS + FORCE ROW LEVEL SECURITY venue isolation under `app_reservations`
 * - Partial unique index allowing at most one ACTIVE row per reservation
 * - CHECK constraints (explicit_opt_in = true, expires_at < both start times)
 * - No DELETE grant on `app_reservations` (withdrawal history preserved)
 *
 * Skips cleanly when `DATABASE_URL` is unset (CI's Postgres job runs it).
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("reservation_time_upgrade_authorizations (real Postgres)", () => {
  const venueA = `rtua-a-${randomUUID()}`;
  const venueB = `rtua-b-${randomUUID()}`;
  const tableA = `rtua-ta-${randomUUID()}`;
  const resA = `rtua-ra-${randomUUID()}`;
  let lockClient: pg.Client;
  let client: pg.Client;

  async function asVenue<T>(venueId: string, fn: () => Promise<T>): Promise<T> {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL ROLE app_reservations");
      await client.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      const result = await fn();
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  }

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    client = new pg.Client({ connectionString: DATABASE_URL! });
    await client.connect();

    await client.query("BEGIN");
    await client.query("SELECT set_config('app.venue_id', $1, true)", [venueA]);
    await client.query(
      `INSERT INTO venues (id, name, slug, iana_timezone, updated_at)
         VALUES ($1, 'RTUA A', $1, 'America/New_York', NOW())`,
      [venueA]
    );
    await client.query(
      `INSERT INTO tables (id, name, capacity, venue_id, updated_at)
         VALUES ($1, 'T1', 4, $2, NOW())`,
      [tableA, venueA]
    );
    await client.query(
      `INSERT INTO reservations (id, date, start_time, end_time, party_size, status, table_id, venue_id, updated_at)
         VALUES ($1, '2026-07-10', '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z', 4, 'CONFIRMED', $2, $3, NOW())`,
      [resA, tableA, venueA]
    );
    await client.query("COMMIT");
  });

  afterAll(async () => {
    try {
      if (client) {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.venue_id', $1, true)", [venueA]);
        await client.query("DELETE FROM venues WHERE id = $1", [venueA]);
        await client.query("COMMIT");
        await client.end();
      }
    } finally {
      if (lockClient) {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
        await lockClient.end();
      }
    }
  });

  it("enforces CHECK constraints for explicit_opt_in and expires_at strictly before both times", async () => {
    // explicit_opt_in = false -> 23514 check_violation
    await expect(
      asVenue(venueA, () =>
        client.query(
          `INSERT INTO reservation_time_upgrade_authorizations (
             id, venue_id, reservation_id, status, explicit_opt_in, service_date,
             original_start_time, original_end_time, target_start_time, target_end_time,
             target_local_time, iana_timezone, party_size, duration_minutes, expires_at, updated_at
           ) VALUES (
             $1, $2, $3, 'ACTIVE', false, '2026-07-10',
             '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z',
             '2026-07-10T22:00:00Z', '2026-07-10T23:30:00Z',
             '18:00', 'America/New_York', 4, 90, '2026-07-10T20:00:00Z', NOW()
           )`,
          [`rtua-chk-optin-${randomUUID()}`, venueA, resA]
        )
      )
    ).rejects.toMatchObject({ code: "23514" });

    // expires_at equal to target_start_time -> 23514 check_violation
    await expect(
      asVenue(venueA, () =>
        client.query(
          `INSERT INTO reservation_time_upgrade_authorizations (
             id, venue_id, reservation_id, status, explicit_opt_in, service_date,
             original_start_time, original_end_time, target_start_time, target_end_time,
             target_local_time, iana_timezone, party_size, duration_minutes, expires_at, updated_at
           ) VALUES (
             $1, $2, $3, 'ACTIVE', true, '2026-07-10',
             '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z',
             '2026-07-10T22:00:00Z', '2026-07-10T23:30:00Z',
             '18:00', 'America/New_York', 4, 90, '2026-07-10T22:00:00Z', NOW()
           )`,
          [`rtua-chk-tgt-${randomUUID()}`, venueA, resA]
        )
      )
    ).rejects.toMatchObject({ code: "23514" });

    // expires_at equal to original_start_time -> 23514 check_violation
    await expect(
      asVenue(venueA, () =>
        client.query(
          `INSERT INTO reservation_time_upgrade_authorizations (
             id, venue_id, reservation_id, status, explicit_opt_in, service_date,
             original_start_time, original_end_time, target_start_time, target_end_time,
             target_local_time, iana_timezone, party_size, duration_minutes, expires_at, updated_at
           ) VALUES (
             $1, $2, $3, 'ACTIVE', true, '2026-07-10',
             '2026-07-10T22:00:00Z', '2026-07-10T23:30:00Z',
             '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z',
             '19:00', 'America/New_York', 4, 90, '2026-07-10T22:00:00Z', NOW()
           )`,
          [`rtua-chk-orig-${randomUUID()}`, venueA, resA]
        )
      )
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("isolates rows by venue under app_reservations, enforces one ACTIVE row and preserves history", async () => {
    const authId1 = `rtua-1-${randomUUID()}`;
    const authId2 = `rtua-2-${randomUUID()}`;

    await asVenue(venueA, async () => {
      await client.query(
        `INSERT INTO reservation_time_upgrade_authorizations (
             id, venue_id, reservation_id, status, explicit_opt_in, service_date,
             original_start_time, original_end_time, target_start_time, target_end_time,
             target_local_time, iana_timezone, party_size, duration_minutes, expires_at, updated_at
           ) VALUES (
             $1, $2, $3, 'ACTIVE', true, '2026-07-10',
             '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z',
             '2026-07-10T22:00:00Z', '2026-07-10T23:30:00Z',
             '18:00', 'America/New_York', 4, 90, '2026-07-10T20:00:00Z', NOW()
           )`,
        [authId1, venueA, resA]
      );
    });

    // Venue B sees zero rows from venue A.
    const seenByB = await asVenue(venueB, async () => {
      const res = await client.query(
        "SELECT id FROM reservation_time_upgrade_authorizations WHERE id = $1",
        [authId1]
      );
      return res.rowCount;
    });
    expect(seenByB).toBe(0);

    // Second ACTIVE row for the same reservation fails unique index (23505).
    await expect(
      asVenue(venueA, () =>
        client.query(
          `INSERT INTO reservation_time_upgrade_authorizations (
               id, venue_id, reservation_id, status, explicit_opt_in, service_date,
               original_start_time, original_end_time, target_start_time, target_end_time,
               target_local_time, iana_timezone, party_size, duration_minutes, expires_at, updated_at
             ) VALUES (
               $1, $2, $3, 'ACTIVE', true, '2026-07-10',
               '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z',
               '2026-07-10T21:30:00Z', '2026-07-10T23:00:00Z',
               '17:30', 'America/New_York', 4, 90, '2026-07-10T20:00:00Z', NOW()
             )`,
          [authId2, venueA, resA]
        )
      )
    ).rejects.toMatchObject({ code: "23505" });

    // DELETE is denied for app_reservations (42501).
    await expect(
      asVenue(venueA, () =>
        client.query("DELETE FROM reservation_time_upgrade_authorizations WHERE id = $1", [authId1])
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Withdraw first row; second ACTIVE insert now succeeds while preserving history.
    await asVenue(venueA, async () => {
      await client.query(
        `UPDATE reservation_time_upgrade_authorizations
           SET status = 'WITHDRAWN', withdrawn_at = NOW(), version = version + 1
           WHERE id = $1`,
        [authId1]
      );
      await client.query(
        `INSERT INTO reservation_time_upgrade_authorizations (
             id, venue_id, reservation_id, status, explicit_opt_in, service_date,
             original_start_time, original_end_time, target_start_time, target_end_time,
             target_local_time, iana_timezone, party_size, duration_minutes, expires_at, updated_at
           ) VALUES (
             $1, $2, $3, 'ACTIVE', true, '2026-07-10',
             '2026-07-10T23:00:00Z', '2026-07-11T00:30:00Z',
             '2026-07-10T21:30:00Z', '2026-07-10T23:00:00Z',
             '17:30', 'America/New_York', 4, 90, '2026-07-10T20:00:00Z', NOW()
           )`,
        [authId2, venueA, resA]
      );
    });

    const count = await asVenue(venueA, async () => {
      const res = await client.query(
        "SELECT count(*)::int AS c FROM reservation_time_upgrade_authorizations WHERE reservation_id = $1",
        [resA]
      );
      return res.rows[0]!.c;
    });
    expect(count).toBe(2);
  });
});
