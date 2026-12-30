-- #15066: a retried public confirm looks its booking up by origin_session_id. Additive: one index, no data change.
-- Fail fast instead of queueing behind long transactions and stalling writes.
SET lock_timeout = '5s';
-- UNSAFE-OK: Prisma runs migrations in a transaction, which rules out CONCURRENTLY. The build blocks reservation writes (not reads) while it runs; lock_timeout bounds only the wait for that lock. One narrow column, so the build is short at today's size (production row count not verified).
CREATE INDEX "reservations_origin_session_id_idx" ON "reservations"("origin_session_id");
RESET lock_timeout;
