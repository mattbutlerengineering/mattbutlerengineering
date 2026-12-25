-- Durable Postgres job queue (ScheduledJob + FOR UPDATE SKIP LOCKED claim helper) (#13680).
-- Additive only: one new enum, one new venue-scoped table with ENABLE + FORCE RLS,
-- and two SECURITY DEFINER plpgsql helpers following ADR-026 (20260920000000 / 20260925010000).

SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ScheduledJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "scheduled_jobs" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "job_type" TEXT NOT NULL,
    "job_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "run_at" TIMESTAMPTZ(3) NOT NULL,
    "locked_at" TIMESTAMPTZ(3),
    "locked_by" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "status" "ScheduledJobStatus" NOT NULL DEFAULT 'PENDING',
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "scheduled_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "scheduled_jobs_attempts_check" CHECK ("attempts" >= 0),
    CONSTRAINT "scheduled_jobs_max_attempts_check" CHECK ("max_attempts" >= 1),
    CONSTRAINT "scheduled_jobs_venue_id_nonempty_check" CHECK (btrim("venue_id") <> '')
);

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_jobs_job_key_key" ON "scheduled_jobs"("job_key");
CREATE INDEX "scheduled_jobs_status_run_at_idx" ON "scheduled_jobs"("status", "run_at");
CREATE INDEX "scheduled_jobs_venue_id_idx" ON "scheduled_jobs"("venue_id");

-- AddForeignKey
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "scheduled_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_jobs" FORCE ROW LEVEL SECURITY;

CREATE POLICY scheduled_jobs_isolation ON "scheduled_jobs"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- Cross-venue admitting policies for SECURITY DEFINER worker/cancel helpers only.
-- Both conjuncts are required under FORCE ROW LEVEL SECURITY on a non-superuser owner
-- (see 20260920000000_add_cross_venue_read_escape_hatch and docs/kb/postgres-rls-owner-and-force.md).
CREATE POLICY scheduled_jobs_cross_venue_select ON "scheduled_jobs"
  FOR SELECT
  USING (
    current_setting('app.cross_venue', true) = 'on'
    AND pg_catalog.pg_has_role(
      current_user,
      (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.scheduled_jobs'::regclass),
      'USAGE'
    )
  );

CREATE POLICY scheduled_jobs_cross_venue_update ON "scheduled_jobs"
  FOR UPDATE
  USING (
    current_setting('app.cross_venue', true) = 'on'
    AND pg_catalog.pg_has_role(
      current_user,
      (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.scheduled_jobs'::regclass),
      'USAGE'
    )
  )
  WITH CHECK (
    current_setting('app.cross_venue', true) = 'on'
    AND pg_catalog.pg_has_role(
      current_user,
      (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.scheduled_jobs'::regclass),
      'USAGE'
    )
  );

-- Claims a batch of due PENDING jobs or expired-lease PROCESSING jobs (with remaining attempts)
-- across venues using FOR UPDATE SKIP LOCKED. Also reaps expired-lease jobs that have already
-- exhausted max_attempts directly to FAILED so they never loop forever after worker crashes.
-- LANGUAGE plpgsql (not sql) so the scan cannot be inlined outside the marker context.
CREATE FUNCTION app_claim_scheduled_jobs(
  p_worker_id text,
  p_batch_size integer,
  p_lease_ms integer,
  p_now timestamptz DEFAULT now()
)
  RETURNS SETOF "scheduled_jobs"
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $fn$
DECLARE
  prior_marker text := current_setting('app.cross_venue', true);
  v_lease_cutoff timestamptz;
BEGIN
  IF p_worker_id IS NULL OR btrim(p_worker_id) = '' THEN
    RAISE EXCEPTION 'app_claim_scheduled_jobs: p_worker_id must be non-empty'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_batch_size IS NULL OR p_batch_size < 1 THEN
    RAISE EXCEPTION 'app_claim_scheduled_jobs: p_batch_size must be >= 1'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_lease_ms IS NULL OR p_lease_ms < 1 THEN
    RAISE EXCEPTION 'app_claim_scheduled_jobs: p_lease_ms must be >= 1'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_lease_cutoff := p_now - make_interval(secs => p_lease_ms / 1000.0);

  PERFORM set_config('app.cross_venue', 'on', true);

  -- Reap expired leases that have exhausted attempts so crashed final attempts terminalize cleanly.
  WITH exhausted AS (
    SELECT j.id
    FROM public."scheduled_jobs" j
    WHERE j.status = 'PROCESSING'
      AND j.locked_at < v_lease_cutoff
      AND j.attempts >= j.max_attempts
    ORDER BY j.locked_at ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public."scheduled_jobs" j
     SET status = 'FAILED',
         locked_at = NULL,
         locked_by = NULL,
         last_error = 'lease expired after max attempts',
         updated_at = p_now
    FROM exhausted
   WHERE j.id = exhausted.id;

  RETURN QUERY
    WITH due AS (
      SELECT j.id
      FROM public."scheduled_jobs" j
      WHERE (j.status = 'PENDING' AND j.run_at <= p_now)
         OR (
           j.status = 'PROCESSING'
           AND j.locked_at < v_lease_cutoff
           AND j.attempts < j.max_attempts
         )
      ORDER BY j.run_at ASC, j.created_at ASC
      LIMIT p_batch_size
      FOR UPDATE SKIP LOCKED
    )
    UPDATE public."scheduled_jobs" j
       SET status = 'PROCESSING',
           locked_at = p_now,
           locked_by = p_worker_id,
           attempts = j.attempts + 1,
           updated_at = p_now
      FROM due
     WHERE j.id = due.id
    RETURNING j.*;

  PERFORM set_config('app.cross_venue', coalesce(prior_marker, ''), true);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION app_claim_scheduled_jobs(text, integer, integer, timestamptz) FROM PUBLIC;

-- Cancels a PENDING scheduled job by job_key when the caller has no venue context.
-- Leaves PROCESSING, COMPLETED, FAILED, and CANCELLED rows untouched and returns false.
CREATE FUNCTION app_cancel_scheduled_job(p_job_key text)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $fn$
DECLARE
  prior_marker text := current_setting('app.cross_venue', true);
  did_cancel boolean;
BEGIN
  IF p_job_key IS NULL OR btrim(p_job_key) = '' THEN
    RETURN false;
  END IF;

  PERFORM set_config('app.cross_venue', 'on', true);

  UPDATE public."scheduled_jobs" j
     SET status = 'CANCELLED',
         locked_at = NULL,
         locked_by = NULL,
         updated_at = now()
   WHERE j.job_key = p_job_key
     AND j.status = 'PENDING';

  did_cancel := FOUND;

  PERFORM set_config('app.cross_venue', coalesce(prior_marker, ''), true);

  RETURN did_cancel;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION app_cancel_scheduled_job(text) FROM PUBLIC;

-- Least-privilege grants: preserve audit history (no DELETE).
GRANT SELECT, INSERT, UPDATE ON TABLE "scheduled_jobs" TO app_reservations;
GRANT EXECUTE ON FUNCTION app_claim_scheduled_jobs(text, integer, integer, timestamptz) TO app_reservations;
GRANT EXECUTE ON FUNCTION app_cancel_scheduled_job(text) TO app_reservations;

RESET lock_timeout;
