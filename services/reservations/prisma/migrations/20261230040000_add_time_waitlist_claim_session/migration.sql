-- The session that claimed a waitlist offer (#14922). The booking made in that session carries the same
-- id in reservations.origin_session_id. Null for claims made before this column existed.
ALTER TABLE "time_waitlist_entries" ADD COLUMN "claim_session_id" TEXT;
