SET lock_timeout = '5s';

-- Reminder moves use the reservation's venue under the existing RLS policy.
REVOKE EXECUTE ON FUNCTION app_cancel_scheduled_job_for_move(text) FROM app_reservations;
DROP FUNCTION app_cancel_scheduled_job_for_move(text);

RESET lock_timeout;
