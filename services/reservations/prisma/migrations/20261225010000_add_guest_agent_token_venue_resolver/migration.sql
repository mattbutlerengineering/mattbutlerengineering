-- Link Once Guest MCP (#13690): enable venue resolution from a guest agent
-- token's SHA-256 hash under FORCE ROW LEVEL SECURITY (ADR-026 §3.3).
-- Additive only: adds one owner-gated cross-venue SELECT policy and extends
-- app_resolve_venue_id with the 'guest_agent_token_hash' kind. Returns only
-- the venue_id (never a row or token hash).

SET lock_timeout = '5s';

CREATE POLICY guest_agent_tokens_cross_venue_read ON "guest_agent_tokens"
  FOR SELECT
  USING (
    current_setting('app.cross_venue', true) = 'on'
    AND pg_catalog.pg_has_role(
      current_user,
      (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.guest_agent_tokens'::regclass),
      'USAGE'
    )
  );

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
    'deposit', 'payment_intent', 'setup_intent', 'venue', 'venue_slug',
    'guest_agent_token_hash'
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
    WHEN 'guest_agent_token_hash' THEN
      SELECT gat.venue_id INTO result_venue_id
      FROM public."guest_agent_tokens" gat
      WHERE gat.token_hash = p_key;
  END CASE;

  PERFORM set_config('app.cross_venue', coalesce(prior_marker, ''), true);

  RETURN result_venue_id;
END;
$fn$;

RESET lock_timeout;
