-- Per-venue switch for guest table choice (#12505). Additive: one boolean column, default off.
SET lock_timeout = '5s';
-- UNSAFE-OK: ADD COLUMN with a constant default is metadata-only on Postgres 11+, no table rewrite.
ALTER TABLE "venues" ADD COLUMN "guest_table_choice" BOOLEAN NOT NULL DEFAULT false;
