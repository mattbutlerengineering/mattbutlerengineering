-- Member's own sign-in display name (#15145), visible only to managers of this venue.
-- Never stores an email address. Null until the member visits with a usable sign-in name.
-- Additive: one nullable column, no data change.
SET lock_timeout = '5s';
ALTER TABLE "venue_memberships" ADD COLUMN "display_name" TEXT;
RESET lock_timeout;
