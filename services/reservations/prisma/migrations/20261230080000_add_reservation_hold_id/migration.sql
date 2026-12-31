-- The hold a booking was made from (#15179), so a retried confirm finds the booking its first try made.
-- No foreign key: the hold row is deleted when it is confirmed. Null for bookings made without a hold
-- or before this column existed. Additive: one column and one index, no data change.
-- Fail fast instead of queueing behind long transactions and stalling the table.
SET lock_timeout = '5s';
ALTER TABLE "reservations" ADD COLUMN "hold_id" TEXT;

-- One hold makes one booking.
-- UNSAFE-OK: Prisma runs migrations in a transaction, which rules out CONCURRENTLY. The ALTER above already holds the table's lock, so reads and writes wait while the index builds; lock_timeout bounds only the wait for that lock. The column is new and all NULL, so the build is one scan, short at today's size (production row count not verified).
CREATE UNIQUE INDEX "reservations_hold_id_key" ON "reservations"("hold_id");
RESET lock_timeout;
