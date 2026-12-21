-- ADR-040 / #10479: a deposit can be taken for a hold, before the reservation exists.
-- Additive and non-destructive: reservation_id becomes nullable, hold_id is a new nullable
-- unique column (no FK: the hold row is deleted on confirm and on expiry).
SET lock_timeout = '5s';

ALTER TABLE "deposits" ALTER COLUMN "reservation_id" DROP NOT NULL;
ALTER TABLE "deposits" ADD COLUMN "hold_id" TEXT;
-- UNSAFE-OK: hold_id is a new, all-NULL column, so the unique index build only scans the (small) deposits table; Prisma runs migrations in a transaction, which rules out CONCURRENTLY, and lock_timeout above bounds the wait.
CREATE UNIQUE INDEX "deposits_hold_id_key" ON "deposits"("hold_id");

-- The venue isolation policy scoped a deposit through its reservation only. A hold deposit has no
-- reservation yet, so it is scoped through its hold (reservation_holds is not an RLS table). Each
-- id a deposit carries is constrained on its own: a deposit that names a reservation of another
-- venue is not admitted just because it also names a hold of this one (a bare OR of the two would),
-- and a deposit that names neither belongs to no venue and is never visible.
DROP POLICY deposit_isolation ON "deposits";
CREATE POLICY deposit_isolation ON "deposits"
  FOR ALL
  USING (
    (
      deposits.reservation_id IS NULL OR EXISTS (
        SELECT 1 FROM "reservations" r
        WHERE r.id = deposits.reservation_id
          AND r.venue_id = current_setting('app.venue_id', true)
      )
    )
    AND (
      deposits.hold_id IS NULL OR EXISTS (
        SELECT 1 FROM "reservation_holds" h
        WHERE h.id = deposits.hold_id
          AND h.venue_id = current_setting('app.venue_id', true)
      )
    )
    AND (deposits.reservation_id IS NOT NULL OR deposits.hold_id IS NOT NULL)
  )
  WITH CHECK (
    (
      deposits.reservation_id IS NULL OR EXISTS (
        SELECT 1 FROM "reservations" r
        WHERE r.id = deposits.reservation_id
          AND r.venue_id = current_setting('app.venue_id', true)
      )
    )
    AND (
      deposits.hold_id IS NULL OR EXISTS (
        SELECT 1 FROM "reservation_holds" h
        WHERE h.id = deposits.hold_id
          AND h.venue_id = current_setting('app.venue_id', true)
      )
    )
    AND (deposits.reservation_id IS NOT NULL OR deposits.hold_id IS NOT NULL)
  );

-- Venue resolution for a deposit id or a Stripe PaymentIntent id must also reach a hold deposit,
-- or the webhook cannot find the venue of an authorisation that lands before the booking confirms.
-- Same function, same marker discipline; only the `deposit` and `payment_intent` branches change.
CREATE OR REPLACE FUNCTION app_resolve_venue_id(p_kind text, p_key text, p_group text DEFAULT NULL)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $fn$
DECLARE
  prior_marker text;
  result_venue_id text;
  match_count integer;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN (
    'reservation', 'table', 'guest', 'floor_plan', 'waitlist_entry',
    'deposit', 'payment_intent', 'venue', 'venue_slug'
  ) THEN
    RAISE EXCEPTION 'app_resolve_venue_id: unknown kind "%"', p_kind
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_key IS NULL THEN
    RETURN NULL;
  END IF;

  prior_marker := current_setting('app.cross_venue', true);
  PERFORM set_config('app.cross_venue', 'on', true);

  CASE p_kind
    WHEN 'reservation' THEN
      SELECT r.venue_id INTO result_venue_id
      FROM public."reservations" r
      WHERE r.id = p_key;
    WHEN 'table' THEN
      SELECT t.venue_id INTO result_venue_id
      FROM public."tables" t
      WHERE t.id = p_key;
    WHEN 'guest' THEN
      SELECT g.venue_id INTO result_venue_id
      FROM public."guests" g
      WHERE g.id = p_key;
    WHEN 'floor_plan' THEN
      SELECT f.venue_id INTO result_venue_id
      FROM public."floor_plans" f
      WHERE f.id = p_key;
    WHEN 'waitlist_entry' THEN
      SELECT w.venue_id INTO result_venue_id
      FROM public."waitlist_entries" w
      WHERE w.id = p_key;
    WHEN 'deposit' THEN
      SELECT coalesce(r.venue_id, h.venue_id) INTO result_venue_id
      FROM public."deposits" d
      LEFT JOIN public."reservations" r ON r.id = d.reservation_id
      LEFT JOIN public."reservation_holds" h ON h.id = d.hold_id
      WHERE d.id = p_key;
    WHEN 'payment_intent' THEN
      -- stripe_payment_intent_id is indexed, not unique: refuse to guess when
      -- more than one deposit carries the same PaymentIntent id.
      SELECT count(*), min(coalesce(r.venue_id, h.venue_id)) INTO match_count, result_venue_id
      FROM public."deposits" d
      LEFT JOIN public."reservations" r ON r.id = d.reservation_id
      LEFT JOIN public."reservation_holds" h ON h.id = d.hold_id
      WHERE d.stripe_payment_intent_id = p_key;

      IF match_count <> 1 THEN
        result_venue_id := NULL;
      END IF;
    WHEN 'venue' THEN
      SELECT v.id INTO result_venue_id
      FROM public."venues" v
      WHERE v.id = p_key
        AND (p_group IS NULL OR v.venue_group_id = p_group);
    WHEN 'venue_slug' THEN
      IF p_group IS NOT NULL THEN
        SELECT v.id INTO result_venue_id
        FROM public."venues" v
        WHERE v.slug = p_key
          AND v.venue_group_id = p_group;
      ELSE
        SELECT count(*), min(v.id) INTO match_count, result_venue_id
        FROM public."venues" v
        WHERE v.slug = p_key;

        IF match_count <> 1 THEN
          result_venue_id := NULL;
        END IF;
      END IF;
  END CASE;

  PERFORM set_config('app.cross_venue', coalesce(prior_marker, ''), true);

  RETURN result_venue_id;
END;
$fn$;

RESET lock_timeout;
