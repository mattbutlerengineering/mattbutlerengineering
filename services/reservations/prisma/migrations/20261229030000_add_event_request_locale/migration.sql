-- The language the guest used on the event request form, for the emails that follow (#14896).
-- AlterTable
ALTER TABLE "event_requests" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en-US';
