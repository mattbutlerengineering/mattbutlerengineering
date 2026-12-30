-- What the guest is still owed after a refund failed later at their bank (#15129).
-- Null means nothing is owed, which is right for every existing row.
ALTER TABLE "deposits" ADD COLUMN "refund_owed_cents" INTEGER;
