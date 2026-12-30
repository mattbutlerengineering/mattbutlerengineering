import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Button, Stack, Text, useToast } from "@mattbutlerengineering/rialto";
import type { TimeUpgradeChangeSummary } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import {
  useAcknowledgeTimeUpgradeFollowUp,
  useVenueTimeUpgradeChanges,
} from "../../hooks/useTimeUpgrades.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./TimeUpgradeNoticesAlert.module.css";

export interface TimeUpgradeNoticesAlertProps {
  venueId: string | null | undefined;
  date: string;
}

function isUnresolvedNotice(change: TimeUpgradeChangeSummary): boolean {
  const notif = change.notification;
  if (!notif) return false;
  if (notif.manualFollowUpAt) return false;
  return notif.status === "FAILED" || notif.status === "PENDING" || notif.status === "PROCESSING";
}

/**
 * Escalates unresolved failed or pending automated time-upgrade move notices
 * to the host stand before service, with a manual follow-up action (#13123).
 * Never reverses a committed move; keeps provider delivery state honest.
 */
export function TimeUpgradeNoticesAlert({ venueId, date }: TimeUpgradeNoticesAlertProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const fmt = useVenueFormat();
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [pendingAuthId, setPendingAuthId] = useState<string | null>(null);

  const changesQuery = useVenueTimeUpgradeChanges({
    venueId,
    date,
    enabled: Boolean(venueId),
  });
  const acknowledge = useAcknowledgeTimeUpgradeFollowUp();

  if (!venueId) return null;

  const unresolved = (changesQuery.data ?? []).filter(isUnresolvedNotice);
  if (unresolved.length === 0) return null;

  const failedCount = unresolved.filter((c) => c.notification?.status === "FAILED").length;
  const hasFailed = failedCount > 0;

  const handleFollowUp = async (change: TimeUpgradeChangeSummary) => {
    setFollowUpError(null);
    setPendingAuthId(change.authorizationId);
    try {
      await acknowledge.mutateAsync({
        venueId,
        authorizationId: change.authorizationId,
      });
      toast({
        title: t("timeUpgrades.hostStand.followUpSuccess"),
        variant: "success",
      });
    } catch (err) {
      setFollowUpError(describeApiError(err).detail);
    } finally {
      setPendingAuthId(null);
    }
  };

  return (
    <section
      aria-label={t("timeUpgrades.hostStand.regionLabel")}
      data-testid="host-stand-time-upgrade-notices"
    >
      <Stack gap="sm">
        <Alert
          variant={hasFailed ? "error" : "warning"}
          title={
            hasFailed
              ? t("timeUpgrades.hostStand.failedTitle", { count: failedCount })
              : t("timeUpgrades.hostStand.pendingTitle", { count: unresolved.length })
          }
        >
          <Stack gap="xs">
            <Text variant="caption" color="secondary">
              {hasFailed
                ? t("timeUpgrades.hostStand.failedDescription")
                : t("timeUpgrades.hostStand.pendingDescription")}
            </Text>

            <ul className={styles.list} data-testid="host-stand-time-upgrade-notices-list">
              {unresolved.map((change) => {
                const notif = change.notification!;
                const original = fmt.formatTime(change.originalStartTime);
                const current = fmt.formatTime(change.currentStartTime);
                const isFailed = notif.status === "FAILED";
                const isBusy = pendingAuthId === change.authorizationId && acknowledge.isPending;

                return (
                  <li key={change.authorizationId} className={styles.item}>
                    <div className={styles.details}>
                      <div className={styles.header}>
                        <Text variant="body" color="primary" as="span">
                          {t("timeUpgrades.changes.timeShift", { original, current })}
                        </Text>
                        <Text variant="caption" color="secondary" as="span">
                          {t("hostStand.panel.party", { count: change.partySize })}
                        </Text>
                        <Badge size="sm" variant={isFailed ? "error" : "warning"}>
                          {t(`timeUpgrades.notification.${notif.status}`)}
                        </Badge>
                      </div>
                      {isFailed && (
                        <Text variant="caption" color="secondary">
                          {t("timeUpgrades.changes.deliveryFailure", {
                            attempts: notif.attempts,
                            error: notif.lastError ?? t("timeUpgrades.changes.unknownError"),
                          })}
                        </Text>
                      )}
                    </div>

                    <div className={styles.actions}>
                      <Button
                        type="button"
                        size="sm"
                        variant={isFailed ? "secondary" : "ghost"}
                        isLoading={isBusy}
                        disabled={acknowledge.isPending}
                        data-testid={`follow-up-${change.authorizationId}`}
                        aria-label={t("timeUpgrades.hostStand.markFollowedUpLabel", {
                          original,
                          current,
                        })}
                        onClick={() => void handleFollowUp(change)}
                      >
                        {t("timeUpgrades.hostStand.markFollowedUp")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Stack>
        </Alert>

        {followUpError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {followUpError}
          </Alert>
        )}
      </Stack>
    </section>
  );
}
