-- Automated cancellation backfill & date-specific notify alerts (#12877).
-- Additive: one new enum and one new venue-scoped table with ENABLE + FORCE RLS.

SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "SlotAlertStatus" AS ENUM ('WAITING', 'NOTIFIED', 'CLAIMED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "slot_alerts" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "window_start_min" INTEGER NOT NULL,
    "window_end_min" INTEGER NOT NULL,
    "party_size" INTEGER NOT NULL,
    "guest_name" TEXT NOT NULL,
    "guest_phone" TEXT,
    "guest_email" TEXT,
    "status" "SlotAlertStatus" NOT NULL DEFAULT 'WAITING',
    "claim_token" TEXT,
    "hold_id" TEXT,
    "offered_start_time" TIMESTAMP(3),
    "offered_table_id" TEXT,
    "notified_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "slot_alerts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "slot_alerts_party_size_check" CHECK ("party_size" >= 1),
    CONSTRAINT "slot_alerts_window_check" CHECK ("window_start_min" >= 0 AND "window_end_min" <= 1440 AND "window_start_min" < "window_end_min")
);

-- CreateIndex
CREATE UNIQUE INDEX "slot_alerts_claim_token_key" ON "slot_alerts"("claim_token");

-- CreateIndex
CREATE INDEX "slot_alerts_venue_id_date_status_idx" ON "slot_alerts"("venue_id", "date", "status");

-- CreateIndex
CREATE INDEX "slot_alerts_status_expires_at_idx" ON "slot_alerts"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "slot_alerts" ADD CONSTRAINT "slot_alerts_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "slot_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "slot_alerts" FORCE ROW LEVEL SECURITY;
CREATE POLICY slot_alert_isolation ON "slot_alerts"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "slot_alerts" TO app_reservations;
