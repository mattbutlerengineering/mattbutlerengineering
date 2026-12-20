-- Big Table v2 (#12878): additive nullable time-window, menu, and decline-note columns.
SET lock_timeout = '5s';

ALTER TABLE "event_requests" ADD COLUMN "start_time" TEXT;
ALTER TABLE "event_requests" ADD COLUMN "end_time" TEXT;

ALTER TABLE "event_proposals" ADD COLUMN "start_time" TEXT;
ALTER TABLE "event_proposals" ADD COLUMN "end_time" TEXT;
ALTER TABLE "event_proposals" ADD COLUMN "menu_id" TEXT;
ALTER TABLE "event_proposals" ADD COLUMN "decline_note" TEXT;
