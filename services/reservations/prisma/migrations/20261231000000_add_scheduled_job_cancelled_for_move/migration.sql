-- Durable marker for unsent reminders cancelled by a booking move (#15242).
-- Additive only: one boolean column with default false on scheduled_jobs,
-- an updated app_cancel_scheduled_job(text) that clears the marker on permanent cancel,
-- and a new SECURITY DEFINER helper app_cancel_scheduled_job_for_move(text) for
-- venue-context-free move cancellations.
SET lock_timeout = '5s';

ALTER TABLE "scheduled_jobs"
  ADD COLUMN "cancelled_for_move" BOOLEAN NOT NULL DEFAULT false;

-- Update permanent cancel helper so cancelling a booking clears any leftover move marker.
-- Still returns true ONLY when a PENDING row was cancelled (false otherwise).
CREATE OR REPLACE FUNCTION app_cancel_scheduled_job(p_job_key text)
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
         cancelled_for_move = false,
         locked_at = NULL,
         locked_by = NULL,
         updated_at = now()
   WHERE j.job_key = p_job_key
     AND j.status = 'PENDING';

  did_cancel := FOUND;

  IF NOT did_cancel THEN
    UPDATE public."scheduled_jobs" j
       SET cancelled_for_move = false,
           updated_at = now()
     WHERE j.job_key = p_job_key
       AND j.status = 'CANCELLED'
       AND j.cancelled_for_move = true;
  END IF;

  PERFORM set_config('app.cross_venue', coalesce(prior_marker, ''), true);

  RETURN did_cancel;
END;
$fn$;

-- Cancels a PENDING scheduled job because its booking moved inside the reminder's lead
-- window, marking cancelled_for_move = true so a later move back out restores it (#15242).
-- Leaves PROCESSING, COMPLETED, FAILED, and already-CANCELLED rows (including prior
-- move-cancelled rows on repeated moves) untouched and returns false.
CREATE FUNCTION app_cancel_scheduled_job_for_move(p_job_key text)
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
         cancelled_for_move = true,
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

REVOKE EXECUTE ON FUNCTION app_cancel_scheduled_job_for_move(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_cancel_scheduled_job_for_move(text) TO app_reservations;

RESET lock_timeout;
