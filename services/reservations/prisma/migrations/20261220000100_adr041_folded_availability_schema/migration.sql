-- ADR-041 Stage 1 (#12835): Folded venue availability schema.
-- Additive and non-destructive: four new enums, five new venue-scoped RLS
-- tables (weekly_schedules, weekly_schedule_services, date_exceptions,
-- availability_blocks, availability_block_tables), and two nullable V2 FK
-- columns on closure_outcomes. Zero V1 tables are modified or dropped.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "DateExceptionKind" AS ENUM ('closed', 'different_hours', 'use_schedule');

-- CreateEnum
CREATE TYPE "DateExceptionSource" AS ENUM ('manual', 'holiday', 'tonight');

-- CreateEnum
CREATE TYPE "AvailabilityBlockTarget" AS ENUM ('venue', 'service', 'channel', 'section', 'table');

-- CreateEnum
CREATE TYPE "AvailabilityBlockSource" AS ENUM ('manual', 'holiday', 'tonight', 'pause');

-- CreateTable
CREATE TABLE "weekly_schedules" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "weekly_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weekly_schedule_services" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "weekly_schedule_id" TEXT NOT NULL,
    "venue_service_id" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "opens_at" INTEGER NOT NULL,
    "last_seating_at" INTEGER NOT NULL,
    "closes_at" INTEGER NOT NULL,
    "seating" JSONB NOT NULL,
    "booking_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rules" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "weekly_schedule_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "date_exceptions" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "kind" "DateExceptionKind" NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "schedule_id" TEXT,
    "services" JSONB,
    "pacing_cap" INTEGER,
    "booking_opens_at" TIMESTAMPTZ(3),
    "source" "DateExceptionSource" NOT NULL DEFAULT 'manual',
    "holiday_key" TEXT,
    "guest_message" VARCHAR(200),
    "staff_note" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "date_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "availability_blocks" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "target_kind" "AvailabilityBlockTarget" NOT NULL,
    "venue_service_id" TEXT,
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "section_id" TEXT,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "repeat_weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "excluded_dates" DATE[] DEFAULT ARRAY[]::DATE[],
    "window" JSONB,
    "source" "AvailabilityBlockSource" NOT NULL DEFAULT 'manual',
    "guest_message" VARCHAR(200),
    "staff_note" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "availability_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "availability_block_tables" (
    "block_id" TEXT NOT NULL,
    "table_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,

    CONSTRAINT "availability_block_tables_pkey" PRIMARY KEY ("block_id","table_id")
);

-- CreateIndex
CREATE INDEX "weekly_schedules_venue_id_idx" ON "weekly_schedules"("venue_id");
CREATE UNIQUE INDEX "weekly_schedules_one_default_per_venue_key" ON "weekly_schedules"("venue_id") WHERE ("is_default" AND "archived_at" IS NULL);

CREATE INDEX "weekly_schedule_services_venue_id_idx" ON "weekly_schedule_services"("venue_id");
CREATE INDEX "weekly_schedule_services_weekly_schedule_id_idx" ON "weekly_schedule_services"("weekly_schedule_id");
CREATE INDEX "weekly_schedule_services_venue_service_id_idx" ON "weekly_schedule_services"("venue_service_id");
CREATE UNIQUE INDEX "weekly_schedule_services_weekly_schedule_id_venue_service_id_weekday_key" ON "weekly_schedule_services"("weekly_schedule_id", "venue_service_id", "weekday");

CREATE INDEX "date_exceptions_venue_id_starts_on_idx" ON "date_exceptions"("venue_id", "starts_on");
CREATE INDEX "date_exceptions_schedule_id_idx" ON "date_exceptions"("schedule_id");

CREATE INDEX "availability_blocks_venue_id_starts_on_idx" ON "availability_blocks"("venue_id", "starts_on");
CREATE INDEX "availability_blocks_venue_service_id_idx" ON "availability_blocks"("venue_service_id");
CREATE INDEX "availability_blocks_section_id_idx" ON "availability_blocks"("section_id");

CREATE INDEX "availability_block_tables_table_id_idx" ON "availability_block_tables"("table_id");
CREATE INDEX "availability_block_tables_venue_id_idx" ON "availability_block_tables"("venue_id");

-- AddForeignKey
ALTER TABLE "weekly_schedules" ADD CONSTRAINT "weekly_schedules_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "weekly_schedule_services" ADD CONSTRAINT "weekly_schedule_services_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "weekly_schedule_services" ADD CONSTRAINT "weekly_schedule_services_weekly_schedule_id_fkey" FOREIGN KEY ("weekly_schedule_id") REFERENCES "weekly_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "weekly_schedule_services" ADD CONSTRAINT "weekly_schedule_services_venue_service_id_fkey" FOREIGN KEY ("venue_service_id") REFERENCES "venue_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "date_exceptions" ADD CONSTRAINT "date_exceptions_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "date_exceptions" ADD CONSTRAINT "date_exceptions_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "weekly_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_venue_service_id_fkey" FOREIGN KEY ("venue_service_id") REFERENCES "venue_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "floor_plan_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "availability_block_tables" ADD CONSTRAINT "availability_block_tables_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "availability_blocks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "availability_block_tables" ADD CONSTRAINT "availability_block_tables_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "availability_block_tables" ADD CONSTRAINT "availability_block_tables_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Nullable V2 FK columns on existing closure_outcomes (expand phase, Stage 1)
ALTER TABLE "closure_outcomes" ADD COLUMN "date_exception_id" TEXT;
ALTER TABLE "closure_outcomes" ADD COLUMN "availability_block_id" TEXT;
-- UNSAFE-OK: date_exception_id is a new all-NULL column; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "closure_outcomes_date_exception_id_idx" ON "closure_outcomes"("date_exception_id");
-- UNSAFE-OK: availability_block_id is a new all-NULL column; Prisma runs migrations inside a transaction where CONCURRENTLY is disallowed, and lock_timeout bounds the wait.
CREATE INDEX "closure_outcomes_availability_block_id_idx" ON "closure_outcomes"("availability_block_id");
ALTER TABLE "closure_outcomes" ADD CONSTRAINT "closure_outcomes_date_exception_id_fkey" FOREIGN KEY ("date_exception_id") REFERENCES "date_exceptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "closure_outcomes" ADD CONSTRAINT "closure_outcomes_availability_block_id_fkey" FOREIGN KEY ("availability_block_id") REFERENCES "availability_blocks"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

-- ADR-026 venue-isolation backstop (ENABLE + FORCE RLS + policy + GRANT to app_reservations)
ALTER TABLE "weekly_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "weekly_schedules" FORCE ROW LEVEL SECURITY;
CREATE POLICY weekly_schedule_isolation ON "weekly_schedules"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "weekly_schedules" TO app_reservations;

ALTER TABLE "weekly_schedule_services" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "weekly_schedule_services" FORCE ROW LEVEL SECURITY;
CREATE POLICY weekly_schedule_service_isolation ON "weekly_schedule_services"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "weekly_schedule_services" TO app_reservations;

ALTER TABLE "date_exceptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "date_exceptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY date_exception_isolation ON "date_exceptions"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "date_exceptions" TO app_reservations;

ALTER TABLE "availability_blocks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "availability_blocks" FORCE ROW LEVEL SECURITY;
CREATE POLICY availability_block_isolation ON "availability_blocks"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "availability_blocks" TO app_reservations;

ALTER TABLE "availability_block_tables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "availability_block_tables" FORCE ROW LEVEL SECURITY;
CREATE POLICY availability_block_table_isolation ON "availability_block_tables"
  FOR ALL
  USING (venue_id = current_setting('app.venue_id', true))
  WITH CHECK (venue_id = current_setting('app.venue_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "availability_block_tables" TO app_reservations;

RESET lock_timeout;
