-- Store the last 10 recently referenced entities ({ kind, id, label }) per chat conversation
-- so follow-up turns resolve IDs without re-running lookup tools (#12945).
-- Strictly additive: nullable JSONB column, no backfill; existing rows stay NULL.
ALTER TABLE "chat_conversations" ADD COLUMN IF NOT EXISTS "recent_entities" JSONB;
