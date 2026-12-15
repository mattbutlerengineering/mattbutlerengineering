-- Audit trail for venue-owner purges of stored chat conversations (#12062). Additive: one new table.
-- Ids and a timestamp only (no title, no chat text). No tenant RLS, like chat_conversations.
CREATE TABLE "chat_purge_audits" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "purged_by_user_id" TEXT NOT NULL,
    "purged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_purge_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "chat_purge_audits_venue_id_purged_at_idx" ON "chat_purge_audits"("venue_id", "purged_at");
