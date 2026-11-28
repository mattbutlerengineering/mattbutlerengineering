-- Issue #10275: tables stored with shape "round" + radius fail TableShapeMetadataSchema, so
-- the response serializer answers HTTP 500 for any route that returns them. The demo venue
-- seeder wrote two such rows from 2026-11-24 (#9512) until #10278 fixed it, and it never
-- updates existing rows. Convert them to the schema's "circle" with width = height = 2 * radius.
--
-- x/y are unchanged: the renderer (apps/hospitality TableShape.tsx) draws every shape centred
-- on (x, y), so a round table's centre coordinates are already a circle's.
--
-- Idempotent: after the update no row has shape "round", so a second run matches nothing.
-- Rows whose radius is not a number are left alone (nothing to derive a diameter from).
--
-- ROW-LEVEL SECURITY: "tables" is FORCE'd (20261009000100), so this owner-run migration sees
-- zero rows unless app.venue_id names a venue, and an UPDATE would silently touch 0 rows.
-- Follow the cross-venue read pattern (ADR-026 section 3.1): list venue ids through
-- app_cross_venue_venues(), then set app.venue_id transaction-locally per venue and update
-- only that venue's rows. Rows with a NULL venue_id are invisible to every session by design
-- and cannot be reached here.
DO $migration$
DECLARE
  v_venue_id text;
BEGIN
  FOR v_venue_id IN SELECT id FROM app_cross_venue_venues(NULL) LOOP
    PERFORM set_config('app.venue_id', v_venue_id, true);

    UPDATE "tables"
    SET "shape_metadata" =
      ("shape_metadata" - 'radius')
      || jsonb_build_object(
        'shape', 'circle',
        'width', 2 * ("shape_metadata"->>'radius')::numeric,
        'height', 2 * ("shape_metadata"->>'radius')::numeric
      )
    WHERE "venue_id" = v_venue_id
      AND "shape_metadata"->>'shape' = 'round'
      AND jsonb_typeof("shape_metadata"->'radius') = 'number';
  END LOOP;

  PERFORM set_config('app.venue_id', '', true);
END
$migration$;
