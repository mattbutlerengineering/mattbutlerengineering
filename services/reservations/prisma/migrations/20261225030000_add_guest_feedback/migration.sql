-- Durable Lifecycle & Recovery Desk (#13683): GuestFeedback.
-- Additive: one new venue-scoped table with ENABLE + FORCE RLS (ADR-026).

SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "guest_feedback" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "reservation_id" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "tags" TEXT[],
    "comment" TEXT,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_feedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guest_feedback_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "guest_feedback_comment_check" CHECK ("comment" IS NULL OR char_length("comment") <= 2000)
);

-- CreateIndex
CREATE UNIQUE INDEX "guest_feedback_reservation_id_key" ON "guest_feedback"("reservation_id");

-- CreateIndex
CREATE INDEX "guest_feedback_venue_id_submitted_at_idx" ON "guest_feedback"("venue_id", "submitted_at");

-- AddForeignKey
ALTER TABLE "guest_feedback" ADD CONSTRAINT "guest_feedback_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_feedback" ADD CONSTRAINT "guest_feedback_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "guest_feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guest_feedback" FORCE ROW LEVEL SECURITY;
CREATE POLICY guest_feedback_isolation ON "guest_feedback"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- Feedback is append-only: the app role never updates or deletes it.
GRANT SELECT, INSERT ON TABLE "guest_feedback" TO app_reservations;

RESET lock_timeout;
