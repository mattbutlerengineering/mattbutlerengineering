-- Optional seat-selection upgrade fee and minimum-spend guarantee on tables, plus snapshotted hold fee (#12876).
-- Additive: nullable integer columns with no default (metadata-only on Postgres, no table rewrite).
SET lock_timeout = '5s';
ALTER TABLE "tables" ADD COLUMN "upgrade_fee_cents" INTEGER;
ALTER TABLE "tables" ADD COLUMN "minimum_spend_cents" INTEGER;
ALTER TABLE "reservation_holds" ADD COLUMN "upgrade_fee_cents" INTEGER;
