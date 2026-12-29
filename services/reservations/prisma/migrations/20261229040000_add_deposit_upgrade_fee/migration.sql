-- The part of a deposit that is a table upgrade fee, charged when the guest dines (#14805).
-- Null on every existing deposit: those guests were told the whole hold is released.
ALTER TABLE "deposits" ADD COLUMN "upgrade_fee_cents" INTEGER;

-- What was charged of that fee after the visit. Null until then, and on every other outcome.
ALTER TABLE "deposits" ADD COLUMN "upgrade_fee_charged_cents" INTEGER;
