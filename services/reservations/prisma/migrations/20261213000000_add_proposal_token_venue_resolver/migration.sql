-- The Big Table (#11562, #11813): a guest opens a proposal link with no account and no venue
-- context, so the venue that owns the token must be resolved before the venue-scoped read can
-- run (ADR-026 §3.3: the lookup that determines the scope cannot run inside the scope).
--
-- Same SECURITY DEFINER + transaction-local marker + owner-conjunct shape as
-- `app_resolve_venue_id` (20260925010000). Returns ONLY the venue id (never a row), keyed by the
-- SHA-256 hex digest of the link token (the plaintext token is never stored or sent to the DB).
SET lock_timeout = '5s';

CREATE POLICY event_proposals_cross_venue_read ON "event_proposals"
  FOR SELECT
  USING (
    current_setting('app.cross_venue', true) = 'on'
    AND pg_catalog.pg_has_role(
      current_user,
      (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.event_proposals'::regclass),
      'USAGE'
    )
  );

CREATE FUNCTION app_resolve_proposal_venue_id(p_token_hash text)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $fn$
DECLARE
  prior_marker text;
  result_venue_id text;
BEGIN
  IF p_token_hash IS NULL THEN
    RETURN NULL;
  END IF;

  prior_marker := current_setting('app.cross_venue', true);
  PERFORM set_config('app.cross_venue', 'on', true);

  SELECT p.venue_id INTO result_venue_id
  FROM public."event_proposals" p
  WHERE p.token_hash = p_token_hash;

  PERFORM set_config('app.cross_venue', coalesce(prior_marker, ''), true);

  RETURN result_venue_id;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION app_resolve_proposal_venue_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_proposal_venue_id(text) TO app_reservations;

RESET lock_timeout;
