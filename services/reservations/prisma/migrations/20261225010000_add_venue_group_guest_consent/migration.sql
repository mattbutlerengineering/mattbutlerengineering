-- Multi-Venue Group Command Center [6/8] (#13703): VenueGroupGuestConsent.
-- Additive: one new group-scoped table (like venue_groups, carries no venue_id /
-- no app.venue_id RLS policy). Stores only an HMAC-SHA256 digest of the normalized
-- guest email, never raw email. Revocation sets revoked_at, so app_reservations
-- receives SELECT, INSERT, UPDATE only (no DELETE).

SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "venue_group_guest_consents" (
    "id" TEXT NOT NULL,
    "venue_group_id" TEXT NOT NULL,
    "guest_email_hash" TEXT NOT NULL,
    "consented_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "venue_group_guest_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "venue_group_guest_consents_venue_group_id_guest_email_hash_key" ON "venue_group_guest_consents"("venue_group_id", "guest_email_hash");

-- AddForeignKey
ALTER TABLE "venue_group_guest_consents" ADD CONSTRAINT "venue_group_guest_consents_venue_group_id_fkey" FOREIGN KEY ("venue_group_id") REFERENCES "venue_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Revocation sets revoked_at; rows are never deleted by app_reservations.
GRANT SELECT, INSERT, UPDATE ON TABLE "venue_group_guest_consents" TO app_reservations;

RESET lock_timeout;
