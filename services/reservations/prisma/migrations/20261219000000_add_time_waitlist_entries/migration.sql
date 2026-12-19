-- Time-based waitlist (ADR-042, #10480). Additive: one new table and enum, no change to existing tables.

-- CreateEnum
CREATE TYPE "TimeWaitlistStatus" AS ENUM ('WAITING', 'OFFERED', 'CLAIMED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "time_waitlist_entries" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "service_date" TEXT NOT NULL,
    "requested_time" TEXT NOT NULL,
    "party_size" INTEGER NOT NULL,
    "guest_name" TEXT NOT NULL,
    "guest_phone" TEXT NOT NULL,
    "status" "TimeWaitlistStatus" NOT NULL DEFAULT 'WAITING',
    "claim_token" TEXT,
    "offer_expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "time_waitlist_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "time_waitlist_entries_party_size_check" CHECK ("party_size" >= 1)
);

-- CreateIndex
CREATE UNIQUE INDEX "time_waitlist_entries_claim_token_key" ON "time_waitlist_entries"("claim_token");

-- Enforce at most one active OFFERED entry per (venue_id, service_date, requested_time) under concurrency.
CREATE UNIQUE INDEX "time_waitlist_entries_one_offered_per_slot" ON "time_waitlist_entries"("venue_id", "service_date", "requested_time") WHERE "status" = 'OFFERED';

-- CreateIndex
CREATE INDEX "time_waitlist_entries_venue_id_service_date_requested_time__idx" ON "time_waitlist_entries"("venue_id", "service_date", "requested_time", "status", "created_at");

-- CreateIndex
CREATE INDEX "time_waitlist_entries_venue_id_service_date_status_idx" ON "time_waitlist_entries"("venue_id", "service_date", "status");

-- CreateIndex
CREATE INDEX "time_waitlist_entries_status_offer_expires_at_idx" ON "time_waitlist_entries"("status", "offer_expires_at");

-- AddForeignKey
ALTER TABLE "time_waitlist_entries" ADD CONSTRAINT "time_waitlist_entries_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "time_waitlist_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "time_waitlist_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY time_waitlist_entry_isolation ON "time_waitlist_entries"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "time_waitlist_entries" TO app_reservations;
