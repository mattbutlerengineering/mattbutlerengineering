-- The language the guest used on the public form, for the texts and emails that follow (#14763).
-- AlterTable
ALTER TABLE "waitlist_entries" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en-US';

-- AlterTable
ALTER TABLE "time_waitlist_entries" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en-US';

-- AlterTable
ALTER TABLE "slot_alerts" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en-US';
