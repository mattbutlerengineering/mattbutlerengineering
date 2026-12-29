import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Badge,
  Button,
  Card,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { TimeUpgradeMode } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import {
  useSetVenueTimeUpgradeMode,
  useVenueTimeUpgradeSettings,
} from "../../hooks/useTimeUpgrades.js";
import { blocksPage } from "../../lib/blocks-page.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../RefreshFailedBanner.js";
import styles from "./TimeUpgradeModeCard.module.css";

function modeBadgeVariant(mode: TimeUpgradeMode): "neutral" | "accent" | "warning" {
  switch (mode) {
    case "ACTIVE":
      return "accent";
    case "OBSERVATION":
      return "warning";
    case "DISABLED":
      return "neutral";
  }
}

/**
 * Venue settings card for `venues.time_upgrade_mode` (`DISABLED | OBSERVATION | ACTIVE`, #13124).
 * Managers can switch between all three modes; Hosts with emergency-close permission can pause
 * (`DISABLED`); other Hosts see read-only status.
 */
export function TimeUpgradeModeCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenueId } = useVenue();
  const settingsQuery = useVenueTimeUpgradeSettings({ venueId: selectedVenueId });
  const setModeMutation = useSetVenueTimeUpgradeMode();
  const [saveErrorState, setSaveErrorState] = useState<{
    venueId: string;
    message: string;
  } | null>(null);
  const saveError = saveErrorState?.venueId === selectedVenueId ? saveErrorState.message : null;

  if (!selectedVenueId) return null;

  if (settingsQuery.isLoading) {
    return (
      <Card title={t("timeUpgrades.settings.title")}>
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={110} />
        </SkeletonGroup>
      </Card>
    );
  }

  if (blocksPage(settingsQuery.error, settingsQuery.data) || !settingsQuery.data) {
    const failure = describeApiError(settingsQuery.error);
    return (
      <Card title={t("timeUpgrades.settings.title")}>
        <ErrorRetryBanner
          title={t("timeUpgrades.settings.loadError")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void settingsQuery.refetch()}
        />
      </Card>
    );
  }

  const settings = settingsQuery.data;
  const modeOptions = [
    { value: "DISABLED", label: t("timeUpgrades.mode.DISABLED") },
    { value: "OBSERVATION", label: t("timeUpgrades.mode.OBSERVATION") },
    { value: "ACTIVE", label: t("timeUpgrades.mode.ACTIVE") },
  ];

  const handleModeChange = async (next: TimeUpgradeMode) => {
    if (next === settings.timeUpgradeMode) return;
    setSaveErrorState(null);
    try {
      await setModeMutation.mutateAsync({ venueId: selectedVenueId, mode: next });
      toast({
        title:
          next === "DISABLED"
            ? t("timeUpgrades.settings.pausedToast")
            : t("timeUpgrades.settings.savedToast", {
                mode: t(`timeUpgrades.mode.${next}`),
              }),
        variant: "success",
      });
    } catch (err) {
      setSaveErrorState({ venueId: selectedVenueId, message: describeApiError(err).detail });
    }
  };

  return (
    <Card title={t("timeUpgrades.settings.title")} data-testid="time-upgrade-settings-card">
      <Stack gap="md">
        <Text variant="caption" color="secondary">
          {t("timeUpgrades.settings.description")}
        </Text>

        <RefreshFailedBanner
          error={settingsQuery.error}
          data={settings}
          onRetry={() => void settingsQuery.refetch()}
        />

        {saveError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {saveError}
          </Alert>
        )}

        <div className={styles.statusRow}>
          <Badge
            variant={modeBadgeVariant(settings.timeUpgradeMode)}
            data-testid="time-upgrade-mode-badge"
          >
            {t(`timeUpgrades.mode.${settings.timeUpgradeMode}`)}
          </Badge>
          <div className={styles.countsRow}>
            <Text variant="caption" color="secondary">
              {t("timeUpgrades.settings.activeAuthorizations", {
                count: settings.activeAuthorizations,
              })}
            </Text>
            <Text variant="caption" color="secondary">
              {t("timeUpgrades.settings.pendingNotifications", {
                count: settings.pendingNotifications,
              })}
            </Text>
            {settings.failedNotifications > 0 && (
              <Badge variant="error" size="sm">
                {t("timeUpgrades.settings.failedNotifications", {
                  count: settings.failedNotifications,
                })}
              </Badge>
            )}
          </div>
        </div>

        {settings.canManage ? (
          <div className={styles.controlsRow}>
            <div className={styles.selectWrap}>
              <Select
                label={t("timeUpgrades.settings.modeLabel")}
                options={modeOptions}
                value={settings.timeUpgradeMode}
                onChange={(value) => void handleModeChange(value as TimeUpgradeMode)}
                disabled={setModeMutation.isPending}
              />
            </div>
            {settings.timeUpgradeMode !== "DISABLED" && (
              <Button
                variant="secondary"
                data-testid="time-upgrade-pause-button"
                onClick={() => void handleModeChange("DISABLED")}
                isLoading={setModeMutation.isPending}
              >
                {t("timeUpgrades.actions.pause")}
              </Button>
            )}
          </div>
        ) : settings.canPause && settings.timeUpgradeMode !== "DISABLED" ? (
          <div className={styles.controlsRow}>
            <Button
              variant="secondary"
              data-testid="time-upgrade-pause-button"
              onClick={() => void handleModeChange("DISABLED")}
              isLoading={setModeMutation.isPending}
            >
              {t("timeUpgrades.actions.pause")}
            </Button>
          </div>
        ) : (
          <Text variant="caption" color="secondary" data-testid="time-upgrade-readonly-hint">
            {t("timeUpgrades.settings.readOnlyHint")}
          </Text>
        )}

        <Text variant="caption" color="secondary">
          {t("timeUpgrades.settings.pauseGuarantee")}
        </Text>
      </Stack>
    </Card>
  );
}
