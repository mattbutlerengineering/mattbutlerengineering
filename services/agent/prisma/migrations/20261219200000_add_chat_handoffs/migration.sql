-- Migration: add_chat_handoffs (#12606, #12857)
SET lock_timeout = '5s';

CREATE TABLE "chat_handoffs" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "from_user_id" TEXT NOT NULL,
    "to_user_id" TEXT,
    "to_label" TEXT,
    "reason" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "suggested_next_step" TEXT NOT NULL,
    "note" TEXT,
    "pending_actions" JSONB,
    "status" TEXT NOT NULL DEFAULT 'open',
    "claimed_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_handoffs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "chat_handoffs_venue_id_status_created_at_idx" ON "chat_handoffs"("venue_id", "status", "created_at");
