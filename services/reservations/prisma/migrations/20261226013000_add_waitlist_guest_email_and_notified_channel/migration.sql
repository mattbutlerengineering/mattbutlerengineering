-- Additive migration for #13793: optional guest email fallback and delivery channel on walk-in waitlist entries.
ALTER TABLE "waitlist_entries" ADD COLUMN "guest_email" TEXT;
ALTER TABLE "waitlist_entries" ADD COLUMN "notified_channel" TEXT;
