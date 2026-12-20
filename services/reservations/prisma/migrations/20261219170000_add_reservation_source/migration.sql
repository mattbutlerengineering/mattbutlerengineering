-- Booking channel attribution on reservations (#12879).
-- Additive: nullable text column with no default (metadata-only on Postgres, no table rewrite).
SET lock_timeout = '5s';
ALTER TABLE "reservations" ADD COLUMN "source" TEXT;
