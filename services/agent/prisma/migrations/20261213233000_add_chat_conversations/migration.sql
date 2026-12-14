-- Saved chat threads and their messages (#12061). Additive: new tables only.
-- No tenant RLS, like gen_confirmed_runs: the agent service has no tenant context, so isolation is the repository `where { id, user_id, venue_id }`.
CREATE TABLE "chat_conversations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "chat_conversation_messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "tool_state" JSONB,
    "proposal_state" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_conversation_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "chat_conversations_user_id_venue_id_updated_at_idx" ON "chat_conversations"("user_id", "venue_id", "updated_at");
CREATE INDEX "chat_conversations_updated_at_idx" ON "chat_conversations"("updated_at");
CREATE UNIQUE INDEX "chat_conversation_messages_conversation_id_idempotency_key_key" ON "chat_conversation_messages"("conversation_id", "idempotency_key");
CREATE UNIQUE INDEX "chat_conversation_messages_conversation_id_position_key" ON "chat_conversation_messages"("conversation_id", "position");

ALTER TABLE "chat_conversation_messages" ADD CONSTRAINT "chat_conversation_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "chat_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
