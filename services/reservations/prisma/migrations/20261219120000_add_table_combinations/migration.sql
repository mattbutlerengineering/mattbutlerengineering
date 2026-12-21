-- Table combinations (joinable table groups, #10483).
-- Additive and non-destructive: two new venue-scoped RLS tables + nullable combination_id on reservations & reservation_holds.
SET lock_timeout = '5s';

CREATE TABLE "table_combinations" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "min_seats" INTEGER NOT NULL,
    "max_seats" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "table_combinations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "table_combinations_seats_check" CHECK ("min_seats" >= 1 AND "max_seats" >= "min_seats")
);

CREATE TABLE "table_combination_members" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "combination_id" TEXT NOT NULL,
    "table_id" TEXT NOT NULL,

    CONSTRAINT "table_combination_members_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "table_combinations_venue_id_name_key" ON "table_combinations"("venue_id", "name");
CREATE INDEX "table_combinations_venue_id_idx" ON "table_combinations"("venue_id");
CREATE INDEX "table_combinations_venue_id_is_active_idx" ON "table_combinations"("venue_id", "is_active");

CREATE UNIQUE INDEX "table_combination_members_combination_id_table_id_key" ON "table_combination_members"("combination_id", "table_id");
CREATE INDEX "table_combination_members_venue_id_idx" ON "table_combination_members"("venue_id");
CREATE INDEX "table_combination_members_combination_id_idx" ON "table_combination_members"("combination_id");
CREATE INDEX "table_combination_members_table_id_idx" ON "table_combination_members"("table_id");

ALTER TABLE "table_combinations" ADD CONSTRAINT "table_combinations_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_combination_members" ADD CONSTRAINT "table_combination_members_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_combination_members" ADD CONSTRAINT "table_combination_members_combination_id_fkey" FOREIGN KEY ("combination_id") REFERENCES "table_combinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_combination_members" ADD CONSTRAINT "table_combination_members_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Nullable combination_id on existing booking tables
ALTER TABLE "reservations" ADD COLUMN "combination_id" TEXT;
-- UNSAFE-OK: combination_id is a new all-NULL column; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "reservations_combination_id_idx" ON "reservations"("combination_id");
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_combination_id_fkey" FOREIGN KEY ("combination_id") REFERENCES "table_combinations"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

ALTER TABLE "reservation_holds" ADD COLUMN "combination_id" TEXT;
-- UNSAFE-OK: combination_id is a new all-NULL column; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "reservation_holds_combination_id_idx" ON "reservation_holds"("combination_id");
ALTER TABLE "reservation_holds" ADD CONSTRAINT "reservation_holds_combination_id_fkey" FOREIGN KEY ("combination_id") REFERENCES "table_combinations"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

-- ADR-026 venue-isolation backstop (ENABLE + FORCE RLS + policy + GRANT to app_reservations)
ALTER TABLE "table_combinations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_combinations" FORCE ROW LEVEL SECURITY;
CREATE POLICY table_combination_isolation ON "table_combinations"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "table_combinations" TO app_reservations;

ALTER TABLE "table_combination_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_combination_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY table_combination_member_isolation ON "table_combination_members"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "table_combination_members" TO app_reservations;

RESET lock_timeout;
