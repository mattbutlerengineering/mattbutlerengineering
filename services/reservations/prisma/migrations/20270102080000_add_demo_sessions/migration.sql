-- Public Hospitality demo sandboxes (ADR-109). Additive.
-- Fail fast instead of queueing behind long transactions and stalling the table.
SET lock_timeout = '5s';

ALTER TABLE "venues" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "venues" ADD COLUMN "demo_template" BOOLEAN NOT NULL DEFAULT false;
-- UNSAFE-OK: Prisma runs migrations in a transaction, which rules out CONCURRENTLY. The ALTERs above already hold the table's lock, so reads and writes wait while the index builds; lock_timeout bounds only the wait for that lock. venues holds one row per venue, so the build is short (production row count not verified).
CREATE INDEX "venues_is_demo_idx" ON "venues"("is_demo");
RESET lock_timeout;

CREATE TABLE "demo_sessions" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "user_sub" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reset_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "demo_sessions_venue_id_key" ON "demo_sessions"("venue_id");
CREATE UNIQUE INDEX "demo_sessions_user_sub_key" ON "demo_sessions"("user_sub");
CREATE INDEX "demo_sessions_expires_at_idx" ON "demo_sessions"("expires_at");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "demo_sessions" TO app_reservations;

-- DESTRUCTIVE: the DELETEs below only ever run inside this function, on one demo session clone; this migration removes no data.
-- A demo reset or expiry must empty the clone, but app_reservations has no DELETE on these three
-- tables, and should not get it for real venues. This runs as the table owner, and only for the demo
-- session clone that is also the current venue context (FORCE RLS still applies to the owner).
CREATE FUNCTION app_wipe_demo_retained_rows(p_venue_id text)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $fn$
BEGIN
  IF p_venue_id NOT LIKE 'demo-session-%'
     OR p_venue_id IS DISTINCT FROM current_setting('app.venue_id', true) THEN
    RAISE EXCEPTION 'app_wipe_demo_retained_rows: not the current demo session venue';
  END IF;

  DELETE FROM public."closure_outcomes" WHERE venue_id = p_venue_id;
  DELETE FROM public."time_waitlist_entries" WHERE venue_id = p_venue_id;
  DELETE FROM public."slot_alerts" WHERE venue_id = p_venue_id;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION app_wipe_demo_retained_rows(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_wipe_demo_retained_rows(text) TO app_reservations;
