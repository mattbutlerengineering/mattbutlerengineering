-- Joinable table groups (#10483, part 1 of 4: #12847). Additive: four new tables, no change to existing columns.
-- Reservation.table_id / reservation_holds.table_id stay untouched, so single-table bookings behave as before.

-- CreateTable
CREATE TABLE "table_combinations" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "min_covers" INTEGER NOT NULL DEFAULT 1,
    "max_covers" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "table_combinations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "table_combinations_min_covers_check" CHECK ("min_covers" >= 1),
    CONSTRAINT "table_combinations_max_covers_check" CHECK ("max_covers" >= "min_covers")
);

-- CreateTable
CREATE TABLE "table_combination_members" (
    "combination_id" TEXT NOT NULL,
    "table_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,

    CONSTRAINT "table_combination_members_pkey" PRIMARY KEY ("combination_id","table_id")
);

-- CreateTable
CREATE TABLE "reservation_tables" (
    "reservation_id" TEXT NOT NULL,
    "table_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,

    CONSTRAINT "reservation_tables_pkey" PRIMARY KEY ("reservation_id","table_id")
);

-- CreateTable
CREATE TABLE "reservation_hold_tables" (
    "hold_id" TEXT NOT NULL,
    "table_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,

    CONSTRAINT "reservation_hold_tables_pkey" PRIMARY KEY ("hold_id","table_id")
);

-- CreateIndex
CREATE INDEX "table_combinations_venue_id_active_idx" ON "table_combinations"("venue_id", "active");
CREATE INDEX "table_combination_members_table_id_idx" ON "table_combination_members"("table_id");
CREATE INDEX "table_combination_members_venue_id_idx" ON "table_combination_members"("venue_id");
CREATE INDEX "reservation_tables_table_id_idx" ON "reservation_tables"("table_id");
CREATE INDEX "reservation_tables_venue_id_idx" ON "reservation_tables"("venue_id");
CREATE INDEX "reservation_hold_tables_table_id_idx" ON "reservation_hold_tables"("table_id");
CREATE INDEX "reservation_hold_tables_venue_id_idx" ON "reservation_hold_tables"("venue_id");

-- AddForeignKey
ALTER TABLE "table_combinations" ADD CONSTRAINT "table_combinations_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_combination_members" ADD CONSTRAINT "table_combination_members_combination_id_fkey" FOREIGN KEY ("combination_id") REFERENCES "table_combinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_combination_members" ADD CONSTRAINT "table_combination_members_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "table_combination_members" ADD CONSTRAINT "table_combination_members_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservation_hold_tables" ADD CONSTRAINT "reservation_hold_tables_hold_id_fkey" FOREIGN KEY ("hold_id") REFERENCES "reservation_holds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reservation_hold_tables" ADD CONSTRAINT "reservation_hold_tables_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reservation_hold_tables" ADD CONSTRAINT "reservation_hold_tables_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ADR-026 venue-isolation backstop
ALTER TABLE "table_combinations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_combinations" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "table_combinations"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "table_combination_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_combination_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "table_combination_members"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "reservation_tables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_tables" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "reservation_tables"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

ALTER TABLE "reservation_hold_tables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_hold_tables" FORCE ROW LEVEL SECURITY;
CREATE POLICY venue_isolation ON "reservation_hold_tables"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "table_combinations" TO app_reservations;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "table_combination_members" TO app_reservations;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "reservation_tables" TO app_reservations;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "reservation_hold_tables" TO app_reservations;
