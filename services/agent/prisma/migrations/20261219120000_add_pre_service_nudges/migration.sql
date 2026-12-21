-- Pre-service nudges (#12054). Additive: two new tables, no change to an existing one.
-- Venue-scoped with RLS on the app.venue_id setting (ADR-026); the repository sets it per transaction.

-- CreateTable
CREATE TABLE "pre_service_nudge_dismissals" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "signal" TEXT NOT NULL,
    "service_key" TEXT NOT NULL,
    "dismissed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pre_service_nudge_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pre_service_nudge_suppressions" (
    "venue_id" TEXT NOT NULL,
    "signal" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pre_service_nudge_suppressions_pkey" PRIMARY KEY ("venue_id", "signal")
);

-- CreateIndex
CREATE UNIQUE INDEX "pre_service_nudge_dismissals_venue_id_signal_service_key_key" ON "pre_service_nudge_dismissals"("venue_id", "signal", "service_key");

-- ADR-026 venue-isolation backstop
ALTER TABLE "pre_service_nudge_dismissals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pre_service_nudge_dismissals" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "pre_service_nudge_dismissals"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "pre_service_nudge_suppressions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pre_service_nudge_suppressions" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "pre_service_nudge_suppressions"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
