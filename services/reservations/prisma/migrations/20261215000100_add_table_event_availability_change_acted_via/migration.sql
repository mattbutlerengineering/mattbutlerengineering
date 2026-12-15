-- Agent attribution (#12060), second half of #12050. Additive and nullable: one new column on each
-- append-only log, no default, no index. 'agent' when the chat agent acted with the staff member's
-- own token; NULL for every existing row and every change made by hand. actor_id stays the staff member.
-- Grants are unchanged: app_reservations keeps SELECT + INSERT on table_events and availability_changes
-- (plus its existing column-level UPDATE on availability_changes.reverted_by only).
SET lock_timeout = '5s';

ALTER TABLE "table_events" ADD COLUMN "acted_via" TEXT;
ALTER TABLE "availability_changes" ADD COLUMN "acted_via" TEXT;

RESET lock_timeout;
