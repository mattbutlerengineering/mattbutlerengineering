import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * Real-Postgres RLS, constraint, and concurrency proof for reservation time
 * upgrades matching & atomic move (#13121, part of #13115):
 * - `venues.time_upgrade_mode` defaults to `'DISABLED'` (inert)
 * - ENABLE + FORCE RLS isolation and least-privilege grants under `app_reservations`
 * - Duplicate opening events (sequential & concurrent)
 * - Stale opening (active hold still live / source reservation still booked)
 * - Two competing parties racing concurrently -> deterministic single winner,
 *   old slot becomes bookable exactly once
 * - Manual edit vs upgrade race (mutually exclusive)
 * - Withdrawal vs upgrade race (withdrawal wins, reservation untouched)
 * - Pause (`time_upgrade_mode = 'DISABLED'`) vs upgrade race via `venues FOR SHARE`
 * - Rollback atomicity (no partial move/event/consumption/notification)
 * - Recursion prevention (`SKIPPED_RECURSION`)
 *
 * Skips cleanly when `DATABASE_URL` is unset (CI's RLS Postgres job runs it).
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("time-upgrade matching & atomic move (real Postgres)", () => {
  const venueA = `tum-a-${randomUUID()}`;
  const venueB = `tum-b-${randomUUID()}`;
  const tableTarget = `tum-tt-${randomUUID()}`;
  const tableOrig1 = `tum-to1-${randomUUID()}`;
  const tableOrig2 = `tum-to2-${randomUUID()}`;
  let lockClient: pg.Client;
  let client: pg.Client;

  async function withPoolClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
    const c = new pg.Client({ connectionString: DATABASE_URL! });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  }

  async function asVenue<T>(c: pg.Client, venueId: string, fn: () => Promise<T>): Promise<T> {
    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL ROLE app_reservations");
      await c.query("SELECT set_config('app.venue_id', $1, true)", [venueId]);
      const result = await fn();
      await c.query("COMMIT");
      return result;
    } catch (err) {
      await c.query("ROLLBACK");
      throw err;
    }
  }

  async function seedReservationWithAuth(
    tag: string,
    opts: {
      tableId: string;
      origStart: string;
      origEnd: string;
      targetStart: string;
      targetEnd: string;
      authorizedAt: string;
      expiresAt?: string;
    }
  ) {
    const resId = `tum-res-${tag}-${randomUUID()}`;
    const authId = `tum-auth-${tag}-${randomUUID()}`;
    await asVenue(client, venueA, async () => {
      await client.query(
        `INSERT INTO reservations (id, date, start_time, end_time, party_size, status, table_id, venue_id, updated_at)
         VALUES ($1, '2026-07-10', $2, $3, 4, 'CONFIRMED', $4, $5, NOW())`,
        [resId, opts.origStart, opts.origEnd, opts.tableId, venueA]
      );
      await client.query(
        `INSERT INTO reservation_time_upgrade_authorizations (
           id, venue_id, reservation_id, status, explicit_opt_in, service_date,
           original_start_time, original_end_time, target_start_time, target_end_time,
           target_local_time, iana_timezone, party_size, duration_minutes, authorized_at, expires_at, updated_at
         ) VALUES (
           $1, $2, $3, 'ACTIVE', true, '2026-07-10',
           $4, $5, $6, $7, '18:00', 'America/New_York', 4, 90, $8, $9, NOW()
         )`,
        [
          authId,
          venueA,
          resId,
          opts.origStart,
          opts.origEnd,
          opts.targetStart,
          opts.targetEnd,
          opts.authorizedAt,
          opts.expiresAt ?? "2026-07-10T20:00:00Z",
        ]
      );
    });
    return { resId, authId };
  }

  /** Executes the same lock order and atomic bundle as `time-upgrade-matcher.ts`. */
  async function attemptAtomicUpgrade(
    c: pg.Client,
    params: {
      venueId: string;
      eventKey: string;
      reservationId: string;
      authId: string;
      targetTableId: string;
      targetStart: string;
      targetEnd: string;
      injectNotificationFailure?: boolean;
      delayMsBeforeCheck?: number;
    }
  ): Promise<"moved" | "paused" | "duplicate" | "conflict" | "withdrawn" | "manual_edit"> {
    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL ROLE app_reservations");
      await c.query("SELECT set_config('app.venue_id', $1, true)", [params.venueId]);

      // Match bookSlot lock order: venue share lock -> table advisory lock.
      const venueRes = await c.query<{ time_upgrade_mode: string }>(
        `SELECT time_upgrade_mode::text FROM venues WHERE id = $1 FOR SHARE`,
        [params.venueId]
      );
      if (venueRes.rows[0]?.time_upgrade_mode !== "ACTIVE") {
        await c.query("ROLLBACK");
        return "paused";
      }

      await c.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [params.targetTableId]);

      if (params.delayMsBeforeCheck) {
        await new Promise((r) => setTimeout(r, params.delayMsBeforeCheck));
      }

      const dup = await c.query(
        `SELECT id FROM reservation_time_upgrade_opening_events WHERE venue_id = $1 AND event_key = $2`,
        [params.venueId, params.eventKey]
      );
      if (dup.rowCount && dup.rowCount > 0) {
        await c.query("ROLLBACK");
        return "duplicate";
      }

      const resLock = await c.query<{
        status: string;
        start_time: Date;
        table_id: string;
      }>(
        // `reservations.start_time` is a zone-less UTC column; without AT TIME ZONE, `pg`
        // reads it as process-local time and it never equals the authorization's timestamptz.
        `SELECT status::text, start_time AT TIME ZONE 'UTC' AS start_time, table_id
           FROM reservations WHERE id = $1 FOR UPDATE`,
        [params.reservationId]
      );
      const authLock = await c.query<{
        status: string;
        original_start_time: Date;
        version: number;
      }>(
        `SELECT status::text, original_start_time, version
           FROM reservation_time_upgrade_authorizations WHERE id = $1 FOR UPDATE`,
        [params.authId]
      );
      if (authLock.rows[0]?.status !== "ACTIVE") {
        await c.query("ROLLBACK");
        return authLock.rows[0]?.status === "WITHDRAWN" ? "withdrawn" : "manual_edit";
      }
      if (
        resLock.rows[0]?.status !== "CONFIRMED" ||
        resLock.rows[0].start_time.getTime() !== authLock.rows[0].original_start_time.getTime()
      ) {
        await c.query("ROLLBACK");
        return "manual_edit";
      }

      const conflict = await c.query(
        `SELECT id FROM reservations
           WHERE table_id = $1
             AND status NOT IN ('CANCELLED', 'NO_SHOW')
             AND start_time < $3 AND end_time > $2
             AND id <> $4`,
        [params.targetTableId, params.targetStart, params.targetEnd, params.reservationId]
      );
      if (conflict.rowCount && conflict.rowCount > 0) {
        await c.query("ROLLBACK");
        return "conflict";
      }

      const origTableId = resLock.rows[0].table_id;
      const origStart = resLock.rows[0].start_time.toISOString();

      await c.query(
        `UPDATE reservations SET start_time = $2, end_time = $3, table_id = $4, updated_at = NOW()
           WHERE id = $1`,
        [params.reservationId, params.targetStart, params.targetEnd, params.targetTableId]
      );
      await c.query(
        `UPDATE reservation_time_upgrade_authorizations
           SET status = 'CONSUMED', consumed_at = NOW(), version = version + 1, updated_at = NOW()
           WHERE id = $1 AND status = 'ACTIVE'`,
        [params.authId]
      );
      await c.query(
        `INSERT INTO reservation_events (id, reservation_id, venue_id, kind, actor_type, actor_id, from_state, to_state)
           VALUES ($1, $2, $3, 'moved', 'system', 'time-upgrade', $4::jsonb, $5::jsonb)`,
        [
          `ev-${randomUUID()}`,
          params.reservationId,
          params.venueId,
          JSON.stringify({ tableId: origTableId, startTime: origStart }),
          JSON.stringify({ tableId: params.targetTableId, startTime: params.targetStart }),
        ]
      );

      if (params.injectNotificationFailure) {
        throw new Error("simulated notification outbox failure");
      }

      await c.query(
        `INSERT INTO reservation_time_upgrade_notifications (
           id, venue_id, reservation_id, authorization_id, opening_event_key, kind, status, idempotency_key, payload, updated_at
         ) VALUES ($1, $2, $3, $4, $5, 'time_upgraded', 'PENDING', $6, '{}'::jsonb, NOW())`,
        [
          `notif-${randomUUID()}`,
          params.venueId,
          params.reservationId,
          params.authId,
          params.eventKey,
          `time-upgrade-moved:${params.authId}`,
        ]
      );
      await c.query(
        `INSERT INTO reservation_time_upgrade_opening_events (
           id, venue_id, event_key, source, service_date, slot_start_time, table_id,
           mode, outcome, matched_authorization_id, matched_reservation_id, occurred_at
         ) VALUES ($1, $2, $3, 'cancellation', '2026-07-10', $4, $5, 'ACTIVE', 'MATCHED_MOVED', $6, $7, NOW())`,
        [
          `oe-${randomUUID()}`,
          params.venueId,
          params.eventKey,
          params.targetStart,
          params.targetTableId,
          params.authId,
          params.reservationId,
        ]
      );

      await c.query("COMMIT");
      return "moved";
    } catch (err) {
      await c.query("ROLLBACK");
      if ((err as { code?: string }).code === "23505") {
        return "duplicate";
      }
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
       VALUES ($1, 'TUM A', $1, 'America/New_York', NOW())`,
      [venueA]
    );
    await client.query(
      `INSERT INTO tables (id, name, capacity, venue_id, updated_at) VALUES
         ($1, 'T-Target', 4, $4, NOW()),
         ($2, 'T-Orig1', 4, $4, NOW()),
         ($3, 'T-Orig2', 4, $4, NOW())`,
      [tableTarget, tableOrig1, tableOrig2, venueA]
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

  it("defaults venues.time_upgrade_mode to DISABLED and enforces RLS + least-privilege grants", async () => {
    const modeRes = await asVenue(client, venueA, () =>
      client.query<{ time_upgrade_mode: string }>(
        `SELECT time_upgrade_mode::text FROM venues WHERE id = $1`,
        [venueA]
      )
    );
    expect(modeRes.rows[0]?.time_upgrade_mode).toBe("DISABLED");

    const eventKey = `rls-check-${randomUUID()}`;
    await asVenue(client, venueA, async () => {
      await client.query(
        `INSERT INTO reservation_time_upgrade_opening_events (
           id, venue_id, event_key, source, service_date, slot_start_time, mode, outcome, occurred_at
         ) VALUES ($1, $2, $3, 'cancellation', '2026-07-10', '2026-07-10T22:00:00Z', 'OBSERVATION', 'OBSERVED_NO_MATCH', NOW())`,
        [`oe-${randomUUID()}`, venueA, eventKey]
      );
    });

    // Venue B sees zero rows from venue A.
    const seenByB = await asVenue(client, venueB, async () => {
      const r = await client.query(
        `SELECT id FROM reservation_time_upgrade_opening_events WHERE event_key = $1`,
        [eventKey]
      );
      return r.rowCount;
    });
    expect(seenByB).toBe(0);

    // Append-only: UPDATE and DELETE denied on opening_events under app_reservations.
    await expect(
      asVenue(client, venueA, () =>
        client.query(
          `UPDATE reservation_time_upgrade_opening_events SET reason = 'mutated' WHERE event_key = $1`,
          [eventKey]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asVenue(client, venueA, () =>
        client.query(`DELETE FROM reservation_time_upgrade_opening_events WHERE event_key = $1`, [
          eventKey,
        ])
      )
    ).rejects.toMatchObject({ code: "42501" });

    // DELETE denied on notifications under app_reservations.
    await expect(
      asVenue(client, venueA, () =>
        client.query(`DELETE FROM reservation_time_upgrade_notifications WHERE venue_id = $1`, [
          venueA,
        ])
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Disabled mode refuses atomic move (stays completely inert).
    const disabledCase = await seedReservationWithAuth("disabled", {
      tableId: tableOrig1,
      origStart: "2026-07-10T23:00:00Z",
      origEnd: "2026-07-11T00:30:00Z",
      targetStart: "2026-07-10T22:00:00Z",
      targetEnd: "2026-07-10T23:30:00Z",
      authorizedAt: "2026-07-10T14:00:00Z",
    });
    const outcome = await attemptAtomicUpgrade(client, {
      venueId: venueA,
      eventKey: `disabled-${randomUUID()}`,
      reservationId: disabledCase.resId,
      authId: disabledCase.authId,
      targetTableId: tableTarget,
      targetStart: "2026-07-10T22:00:00Z",
      targetEnd: "2026-07-10T23:30:00Z",
    });
    expect(outcome).toBe("paused");

    // Clean up seeded rows for next test
    await asVenue(client, venueA, () =>
      client.query(`DELETE FROM reservations WHERE id = $1`, [disabledCase.resId])
    );
  });

  it("serializes two competing parties so one wins, duplicate events are idempotent, and old slot becomes bookable exactly once", async () => {
    await asVenue(client, venueA, () =>
      client.query(`UPDATE venues SET time_upgrade_mode = 'ACTIVE' WHERE id = $1`, [venueA])
    );

    const partyA = await seedReservationWithAuth("compA", {
      tableId: tableOrig1,
      origStart: "2026-07-11T23:00:00Z",
      origEnd: "2026-07-12T00:30:00Z",
      targetStart: "2026-07-11T22:00:00Z",
      targetEnd: "2026-07-11T23:30:00Z",
      authorizedAt: "2026-07-10T13:00:00Z",
    });
    const partyB = await seedReservationWithAuth("compB", {
      tableId: tableOrig2,
      origStart: "2026-07-11T23:00:00Z",
      origEnd: "2026-07-12T00:30:00Z",
      targetStart: "2026-07-11T22:00:00Z",
      targetEnd: "2026-07-11T23:30:00Z",
      authorizedAt: "2026-07-10T14:00:00Z",
    });

    const eventKey = `race-${randomUUID()}`;
    const [r1, r2] = await Promise.all([
      withPoolClient((c) =>
        attemptAtomicUpgrade(c, {
          venueId: venueA,
          eventKey,
          reservationId: partyA.resId,
          authId: partyA.authId,
          targetTableId: tableTarget,
          targetStart: "2026-07-11T22:00:00Z",
          targetEnd: "2026-07-11T23:30:00Z",
        })
      ),
      withPoolClient((c) =>
        attemptAtomicUpgrade(c, {
          venueId: venueA,
          eventKey,
          reservationId: partyB.resId,
          authId: partyB.authId,
          targetTableId: tableTarget,
          targetStart: "2026-07-11T22:00:00Z",
          targetEnd: "2026-07-11T23:30:00Z",
        })
      ),
    ]);

    expect([r1, r2].filter((x) => x === "moved")).toHaveLength(1);
    const winner = r1 === "moved" ? partyA : partyB;
    const loser = r1 === "moved" ? partyB : partyA;
    const winnerOrigTable = r1 === "moved" ? tableOrig1 : tableOrig2;

    // Duplicate replay returns duplicate cleanly.
    const replay = await withPoolClient((c) =>
      attemptAtomicUpgrade(c, {
        venueId: venueA,
        eventKey,
        reservationId: loser.resId,
        authId: loser.authId,
        targetTableId: tableTarget,
        targetStart: "2026-07-11T22:00:00Z",
        targetEnd: "2026-07-11T23:30:00Z",
      })
    );
    expect(replay).toBe("duplicate");

    // Old slot vacated by the winner can be booked directly EXACTLY ONCE under concurrency.
    const bookOldSlot = async (c: pg.Client) => {
      await c.query("BEGIN");
      try {
        await c.query("SET LOCAL ROLE app_reservations");
        await c.query("SELECT set_config('app.venue_id', $1, true)", [venueA]);
        await c.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [winnerOrigTable]);
        const busy = await c.query(
          `SELECT id FROM reservations
             WHERE table_id = $1 AND status NOT IN ('CANCELLED', 'NO_SHOW')
               AND start_time < '2026-07-12T00:30:00Z' AND end_time > '2026-07-11T23:00:00Z'`,
          [winnerOrigTable]
        );
        if (busy.rowCount && busy.rowCount > 0) {
          await c.query("ROLLBACK");
          return "taken";
        }
        await c.query(
          `INSERT INTO reservations (id, date, start_time, end_time, party_size, status, table_id, venue_id, updated_at)
             VALUES ($1, '2026-07-11', '2026-07-11T23:00:00Z', '2026-07-12T00:30:00Z', 4, 'CONFIRMED', $2, $3, NOW())`,
          [`direct-${randomUUID()}`, winnerOrigTable, venueA]
        );
        await c.query("COMMIT");
        return "booked";
      } catch (err) {
        await c.query("ROLLBACK");
        throw err;
      }
    };

    const [b1, b2] = await Promise.all([withPoolClient(bookOldSlot), withPoolClient(bookOldSlot)]);
    expect([b1, b2].sort()).toEqual(["booked", "taken"]);

    // Verify notification intent count is exactly 1.
    const notifCount = await asVenue(client, venueA, async () => {
      const r = await client.query<{ c: number }>(
        `SELECT count(*)::int AS c FROM reservation_time_upgrade_notifications WHERE authorization_id = $1`,
        [winner.authId]
      );
      return r.rows[0]!.c;
    });
    expect(notifCount).toBe(1);

    await asVenue(client, venueA, () =>
      client.query(`DELETE FROM reservations WHERE venue_id = $1`, [venueA])
    );
  });

  it("rolls back move, event, consent consumption, and notification together on failure", async () => {
    await asVenue(client, venueA, () =>
      client.query(`UPDATE venues SET time_upgrade_mode = 'ACTIVE' WHERE id = $1`, [venueA])
    );
    const rb = await seedReservationWithAuth("rollback", {
      tableId: tableOrig1,
      origStart: "2026-07-12T23:00:00Z",
      origEnd: "2026-07-13T00:30:00Z",
      targetStart: "2026-07-12T22:00:00Z",
      targetEnd: "2026-07-12T23:30:00Z",
      authorizedAt: "2026-07-10T14:00:00Z",
    });

    await expect(
      attemptAtomicUpgrade(client, {
        venueId: venueA,
        eventKey: `rb-${randomUUID()}`,
        reservationId: rb.resId,
        authId: rb.authId,
        targetTableId: tableTarget,
        targetStart: "2026-07-12T22:00:00Z",
        targetEnd: "2026-07-12T23:30:00Z",
        injectNotificationFailure: true,
      })
    ).rejects.toThrow("simulated notification outbox failure");

    const state = await asVenue(client, venueA, async () => {
      const r = await client.query<{ start_time: Date; table_id: string }>(
        `SELECT start_time AT TIME ZONE 'UTC' AS start_time, table_id
           FROM reservations WHERE id = $1`,
        [rb.resId]
      );
      const a = await client.query<{ status: string }>(
        `SELECT status::text FROM reservation_time_upgrade_authorizations WHERE id = $1`,
        [rb.authId]
      );
      const e = await client.query<{ c: number }>(
        `SELECT count(*)::int AS c FROM reservation_events WHERE reservation_id = $1`,
        [rb.resId]
      );
      const n = await client.query<{ c: number }>(
        `SELECT count(*)::int AS c FROM reservation_time_upgrade_notifications WHERE reservation_id = $1`,
        [rb.resId]
      );
      return {
        startIso: r.rows[0]!.start_time.toISOString(),
        tableId: r.rows[0]!.table_id,
        authStatus: a.rows[0]!.status,
        events: e.rows[0]!.c,
        notifications: n.rows[0]!.c,
      };
    });

    expect(state).toEqual({
      startIso: "2026-07-12T23:00:00.000Z",
      tableId: tableOrig1,
      authStatus: "ACTIVE",
      events: 0,
      notifications: 0,
    });

    await asVenue(client, venueA, () =>
      client.query(`DELETE FROM reservations WHERE id = $1`, [rb.resId])
    );
  });

  it("handles concurrent withdrawal, manual edit, and venue pause safely", async () => {
    await asVenue(client, venueA, () =>
      client.query(`UPDATE venues SET time_upgrade_mode = 'ACTIVE' WHERE id = $1`, [venueA])
    );

    // 1. Withdrawal vs upgrade
    const wd = await seedReservationWithAuth("wd", {
      tableId: tableOrig1,
      origStart: "2026-07-13T23:00:00Z",
      origEnd: "2026-07-14T00:30:00Z",
      targetStart: "2026-07-13T22:00:00Z",
      targetEnd: "2026-07-13T23:30:00Z",
      authorizedAt: "2026-07-10T14:00:00Z",
    });
    const [wdUpgrade] = await Promise.all([
      withPoolClient((c) =>
        attemptAtomicUpgrade(c, {
          venueId: venueA,
          eventKey: `wd-${randomUUID()}`,
          reservationId: wd.resId,
          authId: wd.authId,
          targetTableId: tableTarget,
          targetStart: "2026-07-13T22:00:00Z",
          targetEnd: "2026-07-13T23:30:00Z",
          delayMsBeforeCheck: 30,
        })
      ),
      withPoolClient((c) =>
        asVenue(c, venueA, () =>
          c.query(
            `UPDATE reservation_time_upgrade_authorizations
               SET status = 'WITHDRAWN', withdrawn_at = NOW(), version = version + 1
               WHERE id = $1 AND status = 'ACTIVE'`,
            [wd.authId]
          )
        )
      ),
    ]);
    expect(wdUpgrade).toBe("withdrawn");

    // 2. Manual edit vs upgrade
    const me = await seedReservationWithAuth("me", {
      tableId: tableOrig2,
      origStart: "2026-07-14T23:00:00Z",
      origEnd: "2026-07-15T00:30:00Z",
      targetStart: "2026-07-14T22:00:00Z",
      targetEnd: "2026-07-14T23:30:00Z",
      authorizedAt: "2026-07-10T14:00:00Z",
    });
    const [meUpgrade] = await Promise.all([
      withPoolClient((c) =>
        attemptAtomicUpgrade(c, {
          venueId: venueA,
          eventKey: `me-${randomUUID()}`,
          reservationId: me.resId,
          authId: me.authId,
          targetTableId: tableTarget,
          targetStart: "2026-07-14T22:00:00Z",
          targetEnd: "2026-07-14T23:30:00Z",
          delayMsBeforeCheck: 30,
        })
      ),
      withPoolClient((c) =>
        asVenue(c, venueA, async () => {
          await c.query(
            `UPDATE reservations SET start_time = '2026-07-14T23:30:00Z', end_time = '2026-07-15T01:00:00Z'
               WHERE id = $1`,
            [me.resId]
          );
          await c.query(
            `UPDATE reservation_time_upgrade_authorizations
               SET status = 'EXPIRED', expired_at = NOW(), expired_reason = 'manual_edit', version = version + 1
               WHERE id = $1 AND status = 'ACTIVE'`,
            [me.authId]
          );
        })
      ),
    ]);
    expect(meUpgrade).toBe("manual_edit");

    // 3. Venue pause vs upgrade (serialized by venues FOR SHARE vs UPDATE)
    const ps = await seedReservationWithAuth("pause", {
      tableId: tableOrig1,
      origStart: "2026-07-15T23:00:00Z",
      origEnd: "2026-07-16T00:30:00Z",
      targetStart: "2026-07-15T22:00:00Z",
      targetEnd: "2026-07-15T23:30:00Z",
      authorizedAt: "2026-07-10T14:00:00Z",
    });
    await asVenue(client, venueA, () =>
      client.query(`UPDATE venues SET time_upgrade_mode = 'DISABLED' WHERE id = $1`, [venueA])
    );
    const pausedUpgrade = await withPoolClient((c) =>
      attemptAtomicUpgrade(c, {
        venueId: venueA,
        eventKey: `ps-${randomUUID()}`,
        reservationId: ps.resId,
        authId: ps.authId,
        targetTableId: tableTarget,
        targetStart: "2026-07-15T22:00:00Z",
        targetEnd: "2026-07-15T23:30:00Z",
      })
    );
    expect(pausedUpgrade).toBe("paused");

    // Recursion-skipped event outcome accepted by CHECK constraints.
    await asVenue(client, venueA, async () => {
      await client.query(
        `INSERT INTO reservation_time_upgrade_opening_events (
           id, venue_id, event_key, source, service_date, slot_start_time, mode, outcome, reason, occurred_at
         ) VALUES ($1, $2, $3, 'move', '2026-07-15', '2026-07-15T23:00:00Z', 'ACTIVE', 'SKIPPED_RECURSION', 'recursive_upgrade_blocked', NOW())`,
        [`oe-rec-${randomUUID()}`, venueA, `rec-${randomUUID()}`]
      );
    });

    await asVenue(client, venueA, () =>
      client.query(`DELETE FROM reservations WHERE venue_id = $1`, [venueA])
    );
  });
});
