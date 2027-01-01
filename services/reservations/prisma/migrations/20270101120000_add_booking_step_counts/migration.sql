-- Booking step counts (ADR-103). Additive: one new counter table, no change to an existing one.
-- One row per (venue, service day, step); `count` goes up each time the public booking page
-- reaches the step. No guest, session, IP or user-agent column.

-- CreateTable
CREATE TABLE "booking_step_counts" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "step" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_step_counts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_step_counts_venue_id_date_step_key" ON "booking_step_counts"("venue_id", "date", "step");

-- AddForeignKey
ALTER TABLE "booking_step_counts" ADD CONSTRAINT "booking_step_counts_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "booking_step_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "booking_step_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_step_count_isolation ON "booking_step_counts"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "booking_step_counts" TO app_reservations;
