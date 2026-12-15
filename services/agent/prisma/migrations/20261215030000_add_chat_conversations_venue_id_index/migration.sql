-- Cover the venue_id tenancy key (#12283). Additive: one index on a new, small table.
CREATE INDEX "chat_conversations_venue_id_idx" ON "chat_conversations"("venue_id");
