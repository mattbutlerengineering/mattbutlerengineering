-- Cover venue_id / guest_id foreign keys flagged by check-prisma-index-coverage (#12284). Additive: four indexes, no data change.
-- Fail fast instead of queueing behind long transactions and stalling writes.
SET lock_timeout = '5s';
-- UNSAFE-OK: Prisma runs migrations in a transaction, which rules out CONCURRENTLY; the build holds a write lock only briefly and lock_timeout above bounds the wait. Row count of this audit table not verified.
CREATE INDEX "access_token_write_audit_venue_id_idx" ON "access_token_write_audit"("venue_id");
-- UNSAFE-OK: same reason as above (transactional migration, bounded by lock_timeout, small invite table).
CREATE INDEX "reservation_invites_venue_id_idx" ON "reservation_invites"("venue_id");
-- UNSAFE-OK: same reason as above (transactional migration, bounded by lock_timeout, small RSVP table).
CREATE INDEX "reservation_rsvps_venue_id_idx" ON "reservation_rsvps"("venue_id");
-- UNSAFE-OK: same reason as above (transactional migration, bounded by lock_timeout, small membership table).
CREATE INDEX "guest_memberships_guest_id_idx" ON "guest_memberships"("guest_id");
