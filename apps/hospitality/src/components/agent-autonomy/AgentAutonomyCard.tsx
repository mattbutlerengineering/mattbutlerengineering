import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  DisabledTooltip,
  SegmentedControl,
  Stack,
  Text,
  type Segment,
} from "@mattbutlerengineering/rialto";
import type { AgentAutonomyLevel, AgentAutonomyTaskType } from "@mbe/api-client";
import { useVenue } from "../../contexts/VenueContext.js";
import { useAgentAutonomy, useUpdateAgentAutonomy } from "../../hooks/useAgentAutonomy.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./AgentAutonomyCard.module.css";

const TASK_TYPES: readonly AgentAutonomyTaskType[] = [
  "reservations",
  "availability",
  "menus",
  "guests",
  "settings",
];

const DEFAULT_LEVEL: AgentAutonomyLevel = "confirm";

export function AgentAutonomyCard() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const autonomyQuery = useAgentAutonomy({ venueId: selectedVenueId });
  const settings = autonomyQuery.data;
  const loadFailure =
    autonomyQuery.error && !settings ? describeApiError(autonomyQuery.error, t) : null;
  const updateAutonomy = useUpdateAgentAutonomy();
  const [error, setError] = useState<string | null>(null);

  if (!selectedVenueId) return null;

  const segments: Segment[] = [
    { id: "observe", label: t("settings.autonomy.levels.observe") },
    { id: "propose", label: t("settings.autonomy.levels.propose") },
    { id: "confirm", label: t("settings.autonomy.levels.confirm") },
  ];

  const handleChange = async (taskType: AgentAutonomyTaskType, next: string) => {
    if (next !== "observe" && next !== "propose" && next !== "confirm") return;
    setError(null);
    try {
      await updateAutonomy.mutateAsync({
        venueId: selectedVenueId,
        settings: { [taskType]: next },
      });
    } catch (err) {
      setError(describeApiError(err, t).detail);
    }
  };

  return (
    <div id="chat-autonomy">
      <Card title={t("settings.autonomy.title")}>
        <Stack gap="md">
          <Text variant="caption" color="secondary">
            {t("settings.autonomy.description")}
          </Text>

          {loadFailure && (
            <ErrorRetryBanner
              title={t("settings.autonomy.loadError")}
              error={loadFailure.detail}
              details={loadFailure.raw}
              onRetry={() => void autonomyQuery.refetch()}
            />
          )}

          <div className={styles.rows}>
            {(settings ? TASK_TYPES : []).map((taskType) => {
              const value = settings?.[taskType] ?? DEFAULT_LEVEL;
              return (
                <div key={taskType} className={styles.row}>
                  <div className={styles.rowHeader}>
                    <Text variant="body">{t(`settings.autonomy.tasks.${taskType}.label`)}</Text>
                    <Text variant="caption" color="secondary">
                      {t(`settings.autonomy.tasks.${taskType}.hint`)}
                    </Text>
                  </div>
                  <div className={styles.controlRow}>
                    <SegmentedControl
                      aria-label={t(`settings.autonomy.tasks.${taskType}.label`)}
                      size="sm"
                      segments={segments}
                      value={value}
                      onChange={(id) => void handleChange(taskType, id)}
                    />
                    <DisabledTooltip
                      disabled
                      disabledReason={t("settings.autonomy.autonomousDisabledReason")}
                    >
                      <Button size="sm" variant="ghost" disabled>
                        {t("settings.autonomy.levels.autonomous")}
                      </Button>
                    </DisabledTooltip>
                  </div>
                </div>
              );
            })}
          </div>

          {error && (
            <Text role="alert" className={styles.error}>
              {error}
            </Text>
          )}
        </Stack>
      </Card>
    </div>
  );
}
