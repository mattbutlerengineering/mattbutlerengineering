-- Link Once Guest MCP (#13689): GuestAgentToken & GuestAgentAudit.
-- Additive: two new venue-scoped tables with ENABLE + FORCE RLS (ADR-026).
-- Only the SHA-256 hash of a token is stored; audit rows carry zero guest PII
-- and keep no FK to guest_agent_tokens so audit history outlives its token.

SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "guest_agent_tokens" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "guest_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "max_party_size" INTEGER NOT NULL,
    "max_deposit_cents" INTEGER NOT NULL,
    "share_dietary" BOOLEAN NOT NULL DEFAULT false,
    "allow_cancel" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guest_agent_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guest_agent_tokens_max_party_size_check" CHECK ("max_party_size" >= 1),
    CONSTRAINT "guest_agent_tokens_max_deposit_cents_check" CHECK ("max_deposit_cents" >= 0)
);

-- CreateTable
CREATE TABLE "guest_agent_audit" (
    "id" TEXT NOT NULL,
    "token_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "confirm_nonce" TEXT,
    "status_code" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_agent_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guest_agent_tokens_token_hash_key" ON "guest_agent_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "guest_agent_tokens_venue_id_guest_id_idx" ON "guest_agent_tokens"("venue_id", "guest_id");

-- CreateIndex
CREATE INDEX "guest_agent_tokens_guest_id_idx" ON "guest_agent_tokens"("guest_id");

-- CreateIndex
CREATE UNIQUE INDEX "guest_agent_audit_confirm_nonce_key" ON "guest_agent_audit"("confirm_nonce");

-- CreateIndex
CREATE INDEX "guest_agent_audit_venue_id_created_at_idx" ON "guest_agent_audit"("venue_id", "created_at");

-- CreateIndex
CREATE INDEX "guest_agent_audit_token_id_idx" ON "guest_agent_audit"("token_id");

-- AddForeignKey
ALTER TABLE "guest_agent_tokens" ADD CONSTRAINT "guest_agent_tokens_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_agent_tokens" ADD CONSTRAINT "guest_agent_tokens_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_agent_audit" ADD CONSTRAINT "guest_agent_audit_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "guest_agent_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guest_agent_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY guest_agent_token_isolation ON "guest_agent_tokens"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "guest_agent_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guest_agent_audit" FORCE ROW LEVEL SECURITY;
CREATE POLICY guest_agent_audit_isolation ON "guest_agent_audit"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- Tokens are revoked, never deleted by app_reservations.
GRANT SELECT, INSERT, UPDATE ON TABLE "guest_agent_tokens" TO app_reservations;

-- Audit is append-only: only status_code may be stamped after insert.
GRANT SELECT, INSERT ON TABLE "guest_agent_audit" TO app_reservations;
GRANT UPDATE ("status_code") ON TABLE "guest_agent_audit" TO app_reservations;

RESET lock_timeout;
