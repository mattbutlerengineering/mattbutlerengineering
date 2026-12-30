-- When the sweep finished checking with Stripe that the upgrade fee was charged (#14965).
-- Null means still to check, which is right for every fee charged before this column existed.
ALTER TABLE "deposits" ADD COLUMN "upgrade_fee_checked_at" TIMESTAMP(3);
