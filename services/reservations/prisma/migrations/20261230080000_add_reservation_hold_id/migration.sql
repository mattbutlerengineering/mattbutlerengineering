-- The hold a booking was made from (#15179), so a retried confirm finds the booking its first try made.
-- No foreign key: the hold row is deleted when it is confirmed. Null for bookings made without a hold
-- or before this column existed.
ALTER TABLE "reservations" ADD COLUMN "hold_id" TEXT;

-- One hold makes one booking.
CREATE UNIQUE INDEX "reservations_hold_id_key" ON "reservations"("hold_id");
