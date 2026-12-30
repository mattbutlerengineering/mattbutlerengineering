-- What the venue gave back outside Stripe after a refund failed (#15136).
ALTER TABLE "deposits" ADD COLUMN "refund_settled_cents" INTEGER;
-- When a returned refund was last sent again, so it is not marked as paid meanwhile.
ALTER TABLE "deposits" ADD COLUMN "refund_retried_at" TIMESTAMP(3);
