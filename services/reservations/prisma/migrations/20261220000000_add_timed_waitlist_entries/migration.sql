-- Time-based waitlist (#10480, ADR-042). Additive: one new table, no change to an existing one.
-- Reuses the existing "WaitlistStatus" enum, so no enum change.

-- CreateTable
CREATE TABLE "timed_waitlist_entries" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "service_date" DATE NOT NULL,
    "requested_time" TEXT NOT NULL,
    "party_size" INTEGER NOT NULL,
    "guest_name" TEXT NOT NULL,
    "guest_phone" TEXT NOT NULL,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'waiting',
    "notified_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timed_waitlist_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "timed_waitlist_entries_party_size_check" CHECK ("party_size" >= 1)
);

-- CreateIndex
CREATE INDEX "timed_waitlist_entries_venue_id_service_date_status_idx" ON "timed_waitlist_entries"("venue_id", "service_date", "status");

-- AddForeignKey
ALTER TABLE "timed_waitlist_entries" ADD CONSTRAINT "timed_waitlist_entries_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "timed_waitlist_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "timed_waitlist_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY timed_waitlist_isolation ON "timed_waitlist_entries"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "timed_waitlist_entries" TO app_reservations;
