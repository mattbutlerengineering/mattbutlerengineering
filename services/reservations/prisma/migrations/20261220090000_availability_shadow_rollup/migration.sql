-- Durable daily rollup of availability shadow-mode comparison counts
-- (ADR-037 #10476, ADR-041 #12838, #12769).
-- Additive: one new system-level non-PII counter table, no change to existing tables.
-- Not venue-scoped (like "personal_access_tokens" and "access_token_write_audit"),
-- so it carries no RLS policy.

-- CreateTable
CREATE TABLE "availability_shadow_rollups" (
    "day" TEXT NOT NULL,
    "pipeline" TEXT NOT NULL,
    "caller" TEXT NOT NULL,
    "compared" INTEGER NOT NULL DEFAULT 0,
    "mismatched" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "availability_shadow_rollups_pkey" PRIMARY KEY ("day","pipeline","caller")
);

GRANT SELECT, INSERT, UPDATE ON TABLE "availability_shadow_rollups" TO app_reservations;
