-- #12870: Stripe SetupIntent card-on-file for advance bookings (>6 days out).
-- Additive and non-destructive: adds nullable stripe_setup_intent_id and
-- stripe_payment_method_id columns on deposits, indexes stripe_setup_intent_id,
-- and extends app_resolve_venue_id with a 'setup_intent' branch so the
-- setup_intent.succeeded webhook can resolve its venue under FORCE RLS.
SET lock_timeout = '5s';

ALTER TABLE "deposits" ADD COLUMN "stripe_setup_intent_id" TEXT;
ALTER TABLE "deposits" ADD COLUMN "stripe_payment_method_id" TEXT;
-- UNSAFE-OK: stripe_setup_intent_id is a new, all-NULL column on the small deposits table; Prisma runs migrations inside a transaction (ruling out CONCURRENTLY), and lock_timeout above bounds the wait.
CREATE INDEX "deposits_stripe_setup_intent_id_idx" ON "deposits"("stripe_setup_intent_id");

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
    'deposit', 'payment_intent', 'setup_intent', 'venue', 'venue_slug'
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
    WHEN 'setup_intent' THEN
      -- stripe_setup_intent_id is indexed, not unique: refuse to guess when
      -- more than one deposit carries the same SetupIntent id.
      SELECT count(*), min(coalesce(r.venue_id, h.venue_id)) INTO match_count, result_venue_id
      FROM public."deposits" d
      LEFT JOIN public."reservations" r ON r.id = d.reservation_id
      LEFT JOIN public."reservation_holds" h ON h.id = d.hold_id
      WHERE d.stripe_setup_intent_id = p_key;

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
