-- Lost Demand miss outcomes (#13119). Strictly additive: two counter columns on
-- no_slot_searches, each defaulting to 0, so existing rows, the unique key, and the existing
-- no_slot_search_isolation RLS policy + grants are untouched. Counts anonymous searches only:
-- never unique guests, lost sales, guest IDs, sessions, or IPs.

-- AlterTable
ALTER TABLE "no_slot_searches"
  ADD COLUMN "alternative_searches" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "complete_miss_searches" INTEGER NOT NULL DEFAULT 0;
