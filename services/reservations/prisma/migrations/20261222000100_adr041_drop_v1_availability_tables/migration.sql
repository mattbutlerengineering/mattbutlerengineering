-- DESTRUCTIVE: ADR-041 Stage 7 (#12841) — drops legacy V1 availability tables, legacy enums, and closure_outcomes.date_rule_id after V2 cutover (#12838, #12839, #12840).
SET lock_timeout = '5s';

-- 1. Drop legacy date_rule_id column, FK and unique index on closure_outcomes.
ALTER TABLE "closure_outcomes" DROP CONSTRAINT IF EXISTS "closure_outcomes_date_rule_id_fkey";
DROP INDEX IF EXISTS "closure_outcomes_date_rule_id_reservation_id_key";
ALTER TABLE "closure_outcomes" DROP COLUMN "date_rule_id";

-- 2. Enforce ClosureOutcome XOR owner constraint via two-step NOT VALID -> VALIDATE (ADR-069).
ALTER TABLE "closure_outcomes"
  ADD CONSTRAINT "closure_outcomes_owner_xor_check"
  CHECK ((("date_exception_id" IS NOT NULL)::int + ("availability_block_id" IS NOT NULL)::int) = 1)
  NOT VALID;
ALTER TABLE "closure_outcomes"
  VALIDATE CONSTRAINT "closure_outcomes_owner_xor_check";

-- Validate Stage 1 V2 FK constraints added NOT VALID.
ALTER TABLE "closure_outcomes" VALIDATE CONSTRAINT "closure_outcomes_date_exception_id_fkey";
ALTER TABLE "closure_outcomes" VALIDATE CONSTRAINT "closure_outcomes_availability_block_id_fkey";

-- 3. Partial unique indexes per owner kind.
-- UNSAFE-OK: Prisma runs migrations in a transaction where CREATE UNIQUE INDEX CONCURRENTLY is disallowed; lock_timeout = '5s' bounds lock wait (ADR-069).
CREATE UNIQUE INDEX "closure_outcomes_date_exception_reservation_key"
  ON "closure_outcomes"("date_exception_id", "reservation_id")
  WHERE "date_exception_id" IS NOT NULL;
-- UNSAFE-OK: Prisma runs migrations in a transaction where CREATE UNIQUE INDEX CONCURRENTLY is disallowed; lock_timeout = '5s' bounds lock wait (ADR-069).
CREATE UNIQUE INDEX "closure_outcomes_block_reservation_key"
  ON "closure_outcomes"("availability_block_id", "reservation_id")
  WHERE "availability_block_id" IS NOT NULL;

-- 4. Drop legacy V1 availability tables in FK order.
DROP TABLE "date_rule_tables";
DROP TABLE "date_rules";
DROP TABLE "schedule_assignments";
DROP TABLE "schedule_services";
DROP TABLE "schedules";

-- 5. Drop legacy V1 enums.
DROP TYPE "DateRuleSource";
DROP TYPE "DateRuleTargetKind";
DROP TYPE "DateRuleKind";
DROP TYPE "ScheduleKind";

RESET lock_timeout;
