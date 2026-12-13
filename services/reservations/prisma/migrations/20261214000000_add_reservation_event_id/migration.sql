-- The Big Table (#11814). Additive and nullable: one new column and an index on reservations.
-- Every table of an accepted proposal shares an event_id; ordinary reservations leave it NULL.
SET lock_timeout = '5s';

ALTER TABLE "reservations" ADD COLUMN "event_id" TEXT;

CREATE INDEX "reservations_event_id_idx" ON "reservations"("event_id");
