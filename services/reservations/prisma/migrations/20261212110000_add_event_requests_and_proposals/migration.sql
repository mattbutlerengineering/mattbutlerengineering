-- The Big Table (#11562). Additive: two new tables, no change to an existing one.

-- CreateEnum
CREATE TYPE "EventRequestStatus" AS ENUM ('NEW', 'PROPOSED', 'ACCEPTED', 'DECLINED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EventProposalStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED');

-- CreateTable
CREATE TABLE "event_requests" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "guest_name" TEXT NOT NULL,
    "guest_email" TEXT NOT NULL,
    "guest_phone" TEXT,
    "party_size" INTEGER NOT NULL,
    "requested_date" DATE NOT NULL,
    "occasion" TEXT,
    "budget_band" TEXT,
    "notes" TEXT,
    "status" "EventRequestStatus" NOT NULL DEFAULT 'NEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "event_requests_party_size_check" CHECK ("party_size" >= 1)
);

-- CreateTable
CREATE TABLE "event_proposals" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "arrangement" JSONB NOT NULL,
    "seat_count" INTEGER NOT NULL,
    "price_per_head_cents" INTEGER,
    "minimum_spend_cents" INTEGER,
    "deposit_cents" INTEGER NOT NULL DEFAULT 0,
    "token_hash" TEXT,
    "expires_at" TIMESTAMP(3),
    "status" "EventProposalStatus" NOT NULL DEFAULT 'DRAFT',
    "accepted_at" TIMESTAMP(3),
    "event_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_proposals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "event_proposals_deposit_cents_check" CHECK ("deposit_cents" >= 0)
);

-- CreateIndex
CREATE INDEX "event_requests_venue_id_status_idx" ON "event_requests"("venue_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "event_proposals_token_hash_key" ON "event_proposals"("token_hash");

-- CreateIndex
CREATE INDEX "event_proposals_venue_id_idx" ON "event_proposals"("venue_id");

-- CreateIndex
CREATE INDEX "event_proposals_request_id_idx" ON "event_proposals"("request_id");

-- At most one accepted proposal per request.
CREATE UNIQUE INDEX "event_proposals_one_accepted_per_request" ON "event_proposals"("request_id") WHERE "status" = 'ACCEPTED';

-- AddForeignKey
ALTER TABLE "event_requests" ADD CONSTRAINT "event_requests_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_proposals" ADD CONSTRAINT "event_proposals_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_proposals" ADD CONSTRAINT "event_proposals_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "event_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "event_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "event_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY event_request_isolation ON "event_requests"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "event_proposals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "event_proposals" FORCE ROW LEVEL SECURITY;
CREATE POLICY event_proposal_isolation ON "event_proposals"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

GRANT SELECT, INSERT, UPDATE ON TABLE "event_requests" TO app_reservations;
GRANT SELECT, INSERT, UPDATE ON TABLE "event_proposals" TO app_reservations;
