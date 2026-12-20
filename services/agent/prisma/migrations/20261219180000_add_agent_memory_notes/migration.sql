-- Migration: add_agent_memory_notes (#12055, #12855)
SET lock_timeout = '5s';

CREATE TABLE "agent_memory_notes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_memory_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "agent_memory_notes_user_id_venue_id_updated_at_idx" ON "agent_memory_notes"("user_id", "venue_id", "updated_at");
CREATE INDEX "agent_memory_notes_venue_id_idx" ON "agent_memory_notes"("venue_id");
