-- Shared Venue Knowledge Base (tsvector + ADR-026 RLS), AgentMemoryNote scope + fts,
-- and scoped spend windows for per-venue daily caps & onboarding (#12946).
-- Strictly additive: zero drops, zero rewrites on existing primary keys.
SET lock_timeout = '5s';

-- CreateTable: venue_knowledge_entries
CREATE TABLE "venue_knowledge_entries" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'staff_only',
    "category" TEXT NOT NULL DEFAULT 'policy',
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "created_by_sub" TEXT NOT NULL,
    "fts" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce("title", '')), 'A') ||
        setweight(to_tsvector('simple', coalesce("category", '')), 'B') ||
        setweight(to_tsvector('simple', coalesce("content", '')), 'C')
    ) STORED,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "venue_knowledge_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "venue_knowledge_entries_venue_id_audience_pinned_idx"
    ON "venue_knowledge_entries"("venue_id", "audience", "pinned");
CREATE INDEX "venue_knowledge_entries_fts_idx"
    ON "venue_knowledge_entries" USING GIN ("fts");

-- ADR-026 venue-isolation backstop
ALTER TABLE "venue_knowledge_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "venue_knowledge_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "venue_knowledge_entries"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

-- AlterTable: agent_memory_notes (additive scope + stored tsvector + GIN index)
ALTER TABLE "agent_memory_notes"
    ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'personal';
ALTER TABLE "agent_memory_notes"
    ADD COLUMN "fts" tsvector GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce("content", ''))
    ) STORED;

-- UNSAFE-OK: agent_memory_notes is a small newly-added table; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "agent_memory_notes_fts_idx"
    ON "agent_memory_notes" USING GIN ("fts");

-- CreateTable: gen_scoped_spend_windows (per-venue daily caps + persisted onboarding spend)
CREATE TABLE "gen_scoped_spend_windows" (
    "scope" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "window_date" DATE NOT NULL,
    "generations" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gen_scoped_spend_windows_pkey" PRIMARY KEY ("scope", "scope_key", "window_date")
);

-- CreateIndex
CREATE INDEX "gen_scoped_spend_windows_window_date_idx"
    ON "gen_scoped_spend_windows"("window_date");
