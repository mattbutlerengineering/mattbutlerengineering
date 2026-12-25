-- Durable Lifecycle & Recovery Desk (#13685): RecoveryCase.
-- Additive: enums + one new venue-scoped table with ENABLE + FORCE RLS (ADR-026).

SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "RecoveryCaseStatus" AS ENUM ('OPEN', 'DRAFTED', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "RecoveryCaseSource" AS ENUM ('FEEDBACK', 'MANUAL');

-- CreateTable
CREATE TABLE "recovery_cases" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "status" "RecoveryCaseStatus" NOT NULL DEFAULT 'OPEN',
    "source" "RecoveryCaseSource" NOT NULL,
    "reservation_id" TEXT,
    "feedback_id" TEXT,
    "summary" TEXT NOT NULL,
    "evidence_snapshot" JSONB NOT NULL,
    "resolution_note" TEXT,
    "resolved_by_sub" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recovery_cases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recovery_cases_feedback_id_key" ON "recovery_cases"("feedback_id");

-- CreateIndex
CREATE INDEX "recovery_cases_venue_id_status_created_at_idx" ON "recovery_cases"("venue_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "recovery_cases_reservation_id_idx" ON "recovery_cases"("reservation_id");

-- AddForeignKey
ALTER TABLE "recovery_cases" ADD CONSTRAINT "recovery_cases_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_cases" ADD CONSTRAINT "recovery_cases_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_cases" ADD CONSTRAINT "recovery_cases_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "guest_feedback"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "recovery_cases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recovery_cases" FORCE ROW LEVEL SECURITY;
CREATE POLICY recovery_cases_isolation ON "recovery_cases"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- Cases are updated as staff draft, resolve, or dismiss them; no DELETE grant.
GRANT SELECT, INSERT, UPDATE ON TABLE "recovery_cases" TO app_reservations;

RESET lock_timeout;
