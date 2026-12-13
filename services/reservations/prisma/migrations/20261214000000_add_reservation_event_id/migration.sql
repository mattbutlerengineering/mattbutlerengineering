-- The Big Table (#11814). Additive and nullable: one new column and an index on reservations.
-- Every table of an accepted proposal shares an event_id; ordinary reservations leave it NULL.
--
-- The index is a plain CREATE INDEX, not CONCURRENTLY: no migration in this repo uses
-- CONCURRENTLY, and `prisma migrate deploy` runs a file as one multi-statement batch, where
-- CONCURRENTLY is rejected inside the implicit transaction block. The column is NULL for every
-- existing row, so the build is a single quick pass and the 5s lock_timeout bounds any wait.
SET lock_timeout = '5s';

ALTER TABLE "reservations" ADD COLUMN "event_id" TEXT;

CREATE INDEX "reservations_event_id_idx" ON "reservations"("event_id");

RESET lock_timeout;
