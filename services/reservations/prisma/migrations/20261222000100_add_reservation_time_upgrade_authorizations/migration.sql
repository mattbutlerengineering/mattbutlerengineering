-- Reservation time upgrades: revocable authorization for one time change (#13118).
-- Additive only: one new enum and one new venue-scoped table with ENABLE + FORCE RLS.
-- Existing reservations carry no row and remain unchanged.

SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ReservationTimeUpgradeStatus" AS ENUM ('ACTIVE', 'WITHDRAWN', 'EXPIRED', 'CONSUMED');

-- CreateTable
CREATE TABLE "reservation_time_upgrade_authorizations" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "reservation_id" TEXT NOT NULL,
    "status" "ReservationTimeUpgradeStatus" NOT NULL DEFAULT 'ACTIVE',
    "explicit_opt_in" BOOLEAN NOT NULL,
    "service_date" TEXT NOT NULL,
    "original_start_time" TIMESTAMPTZ(3) NOT NULL,
    "original_end_time" TIMESTAMPTZ(3) NOT NULL,
    "target_start_time" TIMESTAMPTZ(3) NOT NULL,
    "target_end_time" TIMESTAMPTZ(3) NOT NULL,
    "target_local_time" TEXT NOT NULL,
    "iana_timezone" TEXT NOT NULL,
    "party_size" INTEGER NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "authorized_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawal_reason" TEXT,
    "expired_at" TIMESTAMPTZ(3),
    "expired_reason" TEXT,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reservation_time_upgrade_authorizations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rtua_explicit_opt_in_check" CHECK ("explicit_opt_in" = true),
    CONSTRAINT "rtua_party_size_check" CHECK ("party_size" >= 1),
    CONSTRAINT "rtua_duration_minutes_check" CHECK ("duration_minutes" >= 15 AND "duration_minutes" <= 720),
    CONSTRAINT "rtua_version_check" CHECK ("version" >= 1),
    CONSTRAINT "rtua_original_window_check" CHECK ("original_end_time" > "original_start_time"),
    CONSTRAINT "rtua_target_window_check" CHECK ("target_end_time" > "target_start_time"),
    CONSTRAINT "rtua_target_differs_check" CHECK ("target_start_time" <> "original_start_time"),
    CONSTRAINT "rtua_expires_before_both_check" CHECK ("expires_at" < "original_start_time" AND "expires_at" < "target_start_time")
);

-- Enforce at most one ACTIVE authorization per reservation under concurrency.
CREATE UNIQUE INDEX "reservation_time_upgrade_auth_one_active_per_reservation" ON "reservation_time_upgrade_authorizations"("reservation_id") WHERE "status" = 'ACTIVE';

-- CreateIndex
CREATE INDEX "reservation_time_upgrade_authorizations_venue_id_idx" ON "reservation_time_upgrade_authorizations"("venue_id");

-- CreateIndex
CREATE INDEX "reservation_time_upgrade_authorizations_reservation_id_auth_idx" ON "reservation_time_upgrade_authorizations"("reservation_id", "authorized_at");

-- CreateIndex
CREATE INDEX "reservation_time_upgrade_authorizations_status_expires_at_idx" ON "reservation_time_upgrade_authorizations"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "reservation_time_upgrade_authorizations" ADD CONSTRAINT "reservation_time_upgrade_authorizations_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_time_upgrade_authorizations" ADD CONSTRAINT "reservation_time_upgrade_authorizations_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "reservation_time_upgrade_authorizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_time_upgrade_authorizations" FORCE ROW LEVEL SECURITY;
CREATE POLICY reservation_time_upgrade_auth_isolation ON "reservation_time_upgrade_authorizations"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- Withdrawal/audit history is preserved: no DELETE grant.
GRANT SELECT, INSERT, UPDATE ON TABLE "reservation_time_upgrade_authorizations" TO app_reservations;
