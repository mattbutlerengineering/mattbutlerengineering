-- Cover venue_id / guest_id foreign keys flagged by check-prisma-index-coverage (#12284). Additive: four indexes, no data change.
-- UNSAFE-OK: Prisma runs migrations in a transaction, which rules out CONCURRENTLY; these tables are small invite/audit/membership tables and the lock is brief.
CREATE INDEX "access_token_write_audit_venue_id_idx" ON "access_token_write_audit"("venue_id");
-- UNSAFE-OK: same reason as above (transactional migration, small table).
CREATE INDEX "reservation_invites_venue_id_idx" ON "reservation_invites"("venue_id");
-- UNSAFE-OK: same reason as above (transactional migration, small table).
CREATE INDEX "reservation_rsvps_venue_id_idx" ON "reservation_rsvps"("venue_id");
-- UNSAFE-OK: same reason as above (transactional migration, small table).
CREATE INDEX "guest_memberships_guest_id_idx" ON "guest_memberships"("guest_id");
