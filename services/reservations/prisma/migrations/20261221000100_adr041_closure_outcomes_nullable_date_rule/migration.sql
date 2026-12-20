-- ADR-041 Stage 4 (#12838): Allow V2 ClosureOutcome rows to reference
-- `date_exception_id` or `availability_block_id` without a legacy V1 `date_rule_id`.
-- Metadata-only constraint relaxation (non-destructive, instant lock).
SET lock_timeout = '5s';

ALTER TABLE "closure_outcomes" ALTER COLUMN "date_rule_id" DROP NOT NULL;

RESET lock_timeout;
