-- Cover the venue_id tenancy key (#12283). Additive: one index on a new, small table.
-- UNSAFE-OK: chat_conversations is two days old and tiny; Prisma runs migrations in a transaction, which rules out CONCURRENTLY.
CREATE INDEX "chat_conversations_venue_id_idx" ON "chat_conversations"("venue_id");
