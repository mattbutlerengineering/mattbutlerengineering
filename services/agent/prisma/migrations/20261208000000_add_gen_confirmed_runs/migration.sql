-- Record of confirmed chat writes, so a resent Confirm after a restart sends no second write (#11508). Additive: new table only.
-- No tenant column or RLS, like gen_spec_cache: the agent service has neither, and `key` already names one user, venue and action.
CREATE TABLE "gen_confirmed_runs" (
    "key" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "settled" BOOLEAN NOT NULL DEFAULT false,
    "outcome" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gen_confirmed_runs_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "gen_confirmed_runs_created_at_idx" ON "gen_confirmed_runs"("created_at");
