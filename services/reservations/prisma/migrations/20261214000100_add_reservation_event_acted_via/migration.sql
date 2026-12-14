-- Agent attribution (#12050). Additive and nullable: one new column, no default, no index.
-- 'agent' when the chat agent acted with the staff member's own token; NULL for every
-- existing row and every change made by hand. actor_id stays the staff member.
-- Grants are unchanged: app_reservations keeps SELECT + INSERT on reservation_events.
SET lock_timeout = '5s';

ALTER TABLE "reservation_events" ADD COLUMN "acted_via" TEXT;

RESET lock_timeout;
