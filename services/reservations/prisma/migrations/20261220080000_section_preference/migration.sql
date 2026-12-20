-- Section preference in table fit (#10485).
-- Additive and non-destructive: guest_selectable flag on floor_plan_sections
-- and nullable preferred_section_id on reservations and reservation_holds.
SET lock_timeout = '5s';

ALTER TABLE "floor_plan_sections" ADD COLUMN "guest_selectable" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "reservations" ADD COLUMN "preferred_section_id" TEXT;
-- UNSAFE-OK: preferred_section_id is a new all-NULL column; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "reservations_preferred_section_id_idx" ON "reservations"("preferred_section_id");
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_preferred_section_id_fkey" FOREIGN KEY ("preferred_section_id") REFERENCES "floor_plan_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

ALTER TABLE "reservation_holds" ADD COLUMN "preferred_section_id" TEXT;
-- UNSAFE-OK: preferred_section_id is a new all-NULL column; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "reservation_holds_preferred_section_id_idx" ON "reservation_holds"("preferred_section_id");
ALTER TABLE "reservation_holds" ADD CONSTRAINT "reservation_holds_preferred_section_id_fkey" FOREIGN KEY ("preferred_section_id") REFERENCES "floor_plan_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

RESET lock_timeout;
