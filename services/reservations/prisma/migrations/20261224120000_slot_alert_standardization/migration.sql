-- Standardize future opening requests on SlotAlert (#13626).
-- Additive and non-destructive: three nullable metadata columns on slot_alerts
-- (no defaults, metadata-only on Postgres, zero table rewrite, zero lock hazard).

SET lock_timeout = '5s';

ALTER TABLE "slot_alerts" ADD COLUMN "notification_consent_at" TIMESTAMP(3);
ALTER TABLE "slot_alerts" ADD COLUMN "declined_at" TIMESTAMP(3);
ALTER TABLE "slot_alerts" ADD COLUMN "manage_token_hash" TEXT;

RESET lock_timeout;
