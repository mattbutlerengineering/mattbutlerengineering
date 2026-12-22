-- Reservation time upgrades: venue pilot switch, durable notification intents,
-- and opening-event idempotency/audit log (#13121, part of #13115).
-- Additive only: zero DROP statements, zero destructive changes.
-- Existing venues default to time_upgrade_mode = 'DISABLED' (completely inert).

SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "TimeUpgradeMode" AS ENUM ('DISABLED', 'OBSERVATION', 'ACTIVE');

-- CreateEnum
CREATE TYPE "TimeUpgradeNotificationStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TimeUpgradeOpeningEventOutcome" AS ENUM ('MATCHED_MOVED', 'OBSERVED_MATCH', 'OBSERVED_NO_MATCH', 'NO_MATCH', 'STALE', 'SKIPPED_RECURSION');

-- AlterTable: venue-level pilot switch defaulting off
ALTER TABLE "venues"
  ADD COLUMN "time_upgrade_mode" "TimeUpgradeMode" NOT NULL DEFAULT 'DISABLED';

-- CreateTable: durable notification intent committed atomically with an upgrade move
CREATE TABLE "reservation_time_upgrade_notifications" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "reservation_id" TEXT NOT NULL,
    "authorization_id" TEXT NOT NULL,
    "opening_event_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'time_upgraded',
    "status" "TimeUpgradeNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reservation_time_upgrade_notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rtun_kind_check" CHECK ("kind" = 'time_upgraded'),
    CONSTRAINT "rtun_attempts_check" CHECK ("attempts" >= 0)
);

-- CreateTable: append-only opening event evaluation & idempotency log
CREATE TABLE "reservation_time_upgrade_opening_events" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "event_key" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "service_date" TEXT NOT NULL,
    "slot_start_time" TIMESTAMPTZ(3) NOT NULL,
    "slot_end_time" TIMESTAMPTZ(3),
    "table_id" TEXT,
    "source_reservation_id" TEXT,
    "source_hold_id" TEXT,
    "mode" "TimeUpgradeMode" NOT NULL,
    "outcome" "TimeUpgradeOpeningEventOutcome" NOT NULL,
    "matched_authorization_id" TEXT,
    "matched_reservation_id" TEXT,
    "reason" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reservation_time_upgrade_opening_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rtuoe_source_check" CHECK ("source" IN ('cancellation', 'move', 'hold_release', 'hold_expiry'))
);

-- CreateIndex
CREATE UNIQUE INDEX "reservation_time_upgrade_notifications_authorization_id_key" ON "reservation_time_upgrade_notifications"("authorization_id");
CREATE UNIQUE INDEX "reservation_time_upgrade_notifications_idempotency_key_key" ON "reservation_time_upgrade_notifications"("idempotency_key");
CREATE INDEX "reservation_time_upgrade_notifications_venue_status_idx" ON "reservation_time_upgrade_notifications"("venue_id", "status", "created_at");
CREATE INDEX "reservation_time_upgrade_notifications_reservation_id_idx" ON "reservation_time_upgrade_notifications"("reservation_id");

CREATE UNIQUE INDEX "reservation_time_upgrade_opening_events_venue_event_key" ON "reservation_time_upgrade_opening_events"("venue_id", "event_key");
CREATE INDEX "reservation_time_upgrade_opening_events_venue_slot_idx" ON "reservation_time_upgrade_opening_events"("venue_id", "service_date", "slot_start_time");

-- AddForeignKey
ALTER TABLE "reservation_time_upgrade_notifications" ADD CONSTRAINT "reservation_time_upgrade_notifications_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservation_time_upgrade_notifications" ADD CONSTRAINT "reservation_time_upgrade_notifications_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservation_time_upgrade_notifications" ADD CONSTRAINT "reservation_time_upgrade_notifications_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "reservation_time_upgrade_authorizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "reservation_time_upgrade_opening_events" ADD CONSTRAINT "reservation_time_upgrade_opening_events_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "reservation_time_upgrade_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_time_upgrade_notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY reservation_time_upgrade_notif_isolation ON "reservation_time_upgrade_notifications"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "reservation_time_upgrade_opening_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_time_upgrade_opening_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY reservation_time_upgrade_opening_events_isolation ON "reservation_time_upgrade_opening_events"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- Least-privilege grants:
-- notifications preserve audit history (no DELETE).
GRANT SELECT, INSERT, UPDATE ON TABLE "reservation_time_upgrade_notifications" TO app_reservations;
-- opening events are append-only (no UPDATE, no DELETE).
GRANT SELECT, INSERT ON TABLE "reservation_time_upgrade_opening_events" TO app_reservations;
