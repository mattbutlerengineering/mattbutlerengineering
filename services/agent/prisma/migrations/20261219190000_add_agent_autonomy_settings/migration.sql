-- Migration: add_agent_autonomy_settings (#12056)
SET lock_timeout = '5s';

CREATE TABLE "agent_autonomy_settings" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "task_type" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_autonomy_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_autonomy_settings_user_id_venue_id_task_type_key" ON "agent_autonomy_settings"("user_id", "venue_id", "task_type");
CREATE INDEX "agent_autonomy_settings_user_id_venue_id_idx" ON "agent_autonomy_settings"("user_id", "venue_id");
CREATE INDEX "agent_autonomy_settings_venue_id_idx" ON "agent_autonomy_settings"("venue_id");
