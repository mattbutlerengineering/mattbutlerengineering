-- Public Hospitality demo sandboxes (ADR-109). Additive.
-- Fail fast instead of queueing behind long transactions and stalling the table.
SET lock_timeout = '5s';

ALTER TABLE "venues" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "venues" ADD COLUMN "demo_template" BOOLEAN NOT NULL DEFAULT false;
-- UNSAFE-OK: Prisma runs migrations in a transaction, which rules out CONCURRENTLY. The ALTERs above already hold the table's lock, so reads and writes wait while the index builds; lock_timeout bounds only the wait for that lock. venues holds one row per venue, so the build is short (production row count not verified).
CREATE INDEX "venues_is_demo_idx" ON "venues"("is_demo");
RESET lock_timeout;

CREATE TABLE "demo_sessions" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "user_sub" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reset_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "demo_sessions_venue_id_key" ON "demo_sessions"("venue_id");
CREATE UNIQUE INDEX "demo_sessions_user_sub_key" ON "demo_sessions"("user_sub");
CREATE INDEX "demo_sessions_expires_at_idx" ON "demo_sessions"("expires_at");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "demo_sessions" TO app_reservations;
