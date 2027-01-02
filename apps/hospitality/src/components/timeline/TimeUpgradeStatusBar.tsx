import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Badge,
  Button,
  Drawer,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { Reservation, Table, TimeUpgradeChangeSummary, TimeUpgradeMode } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { UNLESS_COVERED, useFocusAfter } from "../../hooks/useFocusAfter.js";
import { useSSEEventListener } from "../../hooks/useSSESync.js";
import {
  TIME_UPGRADE_CHANGES_QUERY_KEY,
  TIME_UPGRADE_SETTINGS_QUERY_KEY,
  useSetVenueTimeUpgradeMode,
  useVenueTimeUpgradeChanges,
  useVenueTimeUpgradeSettings,
} from "../../hooks/useTimeUpgrades.js";
import { blocksPage } from "../../lib/blocks-page.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../RefreshFailedBanner.js";
import { timeUpgradeReasonText } from "./time-upgrade-reason.js";
import styles from "./TimeUpgradeStatusBar.module.css";

export interface TimeUpgradeStatusBarProps {
  venueId: string | null;
  date: string;
  tables: readonly Table[];
  /** The day's bookings: the change summary names no guest, so names come from here. */
  reservations: readonly Reservation[];
  onSelectReservation: (reservationId: string) => void;
}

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

function notificationVariant(status: string): "neutral" | "accent" | "warning" | "error" {
  switch (status) {
    case "SENT":
      return "accent";
    case "FAILED":
      return "error";
    case "PENDING":
    case "PROCESSING":
      return "warning";
    default:
      return "neutral";
  }
}

function tableLabel(tableId: string | null, tables: readonly Table[]): string {
  if (!tableId) return "—";
  return tables.find((tbl) => tbl.id === tableId)?.name ?? tableId;
}

/**
 * Compact tablet-friendly live status bar on the Host Timeline (#13124).
 * Shows venue time-upgrade mode, changed-reservation count, notification follow-up
 * alerts, role-scoped Pause button, and a drawer listing original vs current times,
 * reason, follow-up delivery state, and consistency check.
 */
export function TimeUpgradeStatusBar({
  venueId,
  date,
  tables,
  reservations,
  onSelectReservation,
}: TimeUpgradeStatusBarProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const fmt = useVenueFormat();
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pauseErrorState, setPauseErrorState] = useState<{
    venueId: string;
    message: string;
  } | null>(null);
  // A pause takes its own button away, so the bar stays to hold the focus.
  const [pausedVenueId, setPausedVenueId] = useState<string | null>(null);
  const { focusAfter } = useFocusAfter();
  const pauseError = pauseErrorState?.venueId === venueId ? pauseErrorState.message : null;

  const settingsQuery = useVenueTimeUpgradeSettings({ venueId });
  const changesQuery = useVenueTimeUpgradeChanges({ venueId, date });
  const setModeMutation = useSetVenueTimeUpgradeMode();

  // Keep the live view synchronized with reservation SSE events for this venue.
  useSSEEventListener((event) => {
    if (!venueId) return;
    if (
      event.type === "reservation:updated" ||
      event.type === "reservation:created" ||
      event.type === "reservation:cancelled"
    ) {
      void queryClient.invalidateQueries({ queryKey: [TIME_UPGRADE_CHANGES_QUERY_KEY, venueId] });
      void queryClient.invalidateQueries({ queryKey: [TIME_UPGRADE_SETTINGS_QUERY_KEY, venueId] });
    }
  });

  if (!venueId || settingsQuery.isLoading) return null;

  if (blocksPage(settingsQuery.error, settingsQuery.data) || !settingsQuery.data) {
    const failure = describeApiError(settingsQuery.error);
    return (
      <section
        aria-label={t("timeUpgrades.timeline.regionLabel")}
        data-testid="time-upgrade-status-bar-error"
      >
        <ErrorRetryBanner
          title={t("timeUpgrades.settings.loadError")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void settingsQuery.refetch()}
        />
      </section>
    );
  }

  const settings = settingsQuery.data;
  const changes = changesQuery.data ?? [];
  const nothingToSee =
    settings.timeUpgradeMode === "DISABLED" &&
    pausedVenueId !== venueId &&
    !changesQuery.error &&
    changes.length === 0 &&
    settings.activeAuthorizations + settings.pendingNotifications + settings.failedNotifications ===
      0;
  if (nothingToSee) return null;

  const movedCount = changes.filter((c) => c.status === "CONSUMED").length;
  const inconsistentCount = changes.filter((c) => !c.consistent).length;

  const handlePause = async () => {
    setPauseErrorState(null);
    setPausedVenueId(venueId);
    try {
      await setModeMutation.mutateAsync({ venueId, mode: "DISABLED" });
      toast({ title: t("timeUpgrades.settings.pausedToast"), variant: "success" });
      focusAfter({ kind: "testId", testId: "time-upgrade-changes-trigger" }, UNLESS_COVERED);
    } catch (err) {
      setPauseErrorState({ venueId, message: describeApiError(err).detail });
    }
  };

  const renderChange = (change: TimeUpgradeChangeSummary) => {
    const booking = reservations.find((r) => r.id === change.reservationId);
    const guest = booking?.guestName ?? t("timeline.guest");
    const reason = timeUpgradeReasonText(change, t);
    const origTime = fmt.formatTime(change.originalStartTime);
    const currTime = fmt.formatTime(change.currentStartTime);
    const targetTime = fmt.formatTime(change.targetStartTime);
    const origTable = tableLabel(change.originalTableId, tables);
    const currTable = tableLabel(change.currentTableId, tables);

    return (
      <li key={change.authorizationId} className={styles.changeItem}>
        <Stack gap="xs">
          <div className={styles.changeHeader}>
            <div className={styles.timesLine}>
              <Text variant="body" color="primary" as="span">
                <strong>{guest}</strong>
              </Text>
              <Text variant="body" color="primary" as="span">
                {t("timeUpgrades.changes.timeShift", {
                  original: origTime,
                  current: currTime,
                })}
              </Text>
              <Text variant="caption" color="secondary" as="span">
                · {t("timeline.guests", { count: change.partySize })}
              </Text>
            </div>
            <div className={styles.badgeRow}>
              <Badge size="sm" variant={change.status === "CONSUMED" ? "accent" : "neutral"}>
                {t(`timeUpgrades.reasons.${change.reason}`)}
              </Badge>
              {change.notification && (
                <Badge size="sm" variant={notificationVariant(change.notification.status)}>
                  {t(`timeUpgrades.notification.${change.notification.status}`)}
                </Badge>
              )}
              {!change.consistent && (
                <Badge size="sm" variant="warning">
                  {t("timeUpgrades.changes.modifiedAfterUpgrade")}
                </Badge>
              )}
            </div>
          </div>

          <Text variant="caption" color="secondary">
            {change.originalTableId
              ? t("timeUpgrades.changes.tableShift", {
                  from: origTable,
                  to: currTable,
                })
              : t("timeUpgrades.changes.targetPreview", {
                  target: targetTime,
                  table: currTable,
                })}
          </Text>

          {reason && (
            <Text variant="caption" color="secondary">
              {t("timeUpgrades.changes.detailReason", { reason })}
            </Text>
          )}

          {change.notification && change.notification.status === "FAILED" && (
            <Text variant="caption" color="secondary">
              {t("timeUpgrades.changes.deliveryFailure", {
                attempts: change.notification.attempts,
                error: change.notification.lastError ?? t("timeUpgrades.changes.unknownError"),
              })}
            </Text>
          )}

          <div>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("timeUpgrades.changes.viewReservationFor", { guest })}
              onClick={() => {
                setDrawerOpen(false);
                onSelectReservation(change.reservationId);
              }}
            >
              {t("timeUpgrades.changes.viewReservation")}
            </Button>
          </div>
        </Stack>
      </li>
    );
  };

  return (
    <>
      <RefreshFailedBanner
        error={settingsQuery.error}
        data={settings}
        onRetry={() => void settingsQuery.refetch()}
      />
      <section
        aria-label={t("timeUpgrades.timeline.regionLabel")}
        className={styles.bar}
        data-testid="time-upgrade-status-bar"
      >
        <div className={styles.statusGroup}>
          <Badge
            size="sm"
            variant={modeBadgeVariant(settings.timeUpgradeMode)}
            data-testid="timeline-time-upgrade-mode"
          >
            {t(`timeUpgrades.mode.${settings.timeUpgradeMode}`)}
          </Badge>
          <Text variant="caption" color="secondary">
            {changesQuery.data
              ? t("timeUpgrades.timeline.changedCount", { count: movedCount })
              : changesQuery.error
                ? t("timeUpgrades.changes.loadError")
                : null}
          </Text>
          {settings.pendingNotifications > 0 && (
            <Badge size="sm" variant="warning">
              {t("timeUpgrades.settings.pendingNotifications", {
                count: settings.pendingNotifications,
              })}
            </Badge>
          )}
          {settings.failedNotifications > 0 && (
            <Badge size="sm" variant="error">
              {t("timeUpgrades.settings.failedNotifications", {
                count: settings.failedNotifications,
              })}
            </Badge>
          )}
          {inconsistentCount > 0 && (
            <Badge size="sm" variant="warning">
              {t("timeUpgrades.timeline.driftCount", { count: inconsistentCount })}
            </Badge>
          )}
        </div>

        <div className={styles.actionsGroup}>
          <Button
            variant="secondary"
            size="sm"
            data-testid="time-upgrade-changes-trigger"
            onClick={() => setDrawerOpen(true)}
          >
            {changesQuery.data
              ? t("timeUpgrades.timeline.openChanges", { count: changes.length })
              : t("timeUpgrades.timeline.openChangesUnread")}
          </Button>
          {settings.canPause && settings.timeUpgradeMode !== "DISABLED" && (
            <Button
              variant="ghost"
              size="sm"
              data-testid="timeline-time-upgrade-pause"
              onClick={() => void handlePause()}
              isLoading={setModeMutation.isPending}
            >
              {t("timeUpgrades.actions.pause")}
            </Button>
          )}
        </div>
      </section>

      {pauseError && (
        <Alert variant="error" title={t("alertTitle.saveFailed")}>
          {pauseError}
        </Alert>
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        side="right"
        size="default"
        title={t("timeUpgrades.changes.drawerTitle")}
      >
        <Stack gap="md">
          <Text variant="caption" color="secondary">
            {t("timeUpgrades.changes.drawerDescription")}
          </Text>

          {changesQuery.error && (
            <ErrorRetryBanner
              title={t("timeUpgrades.changes.loadError")}
              error={describeApiError(changesQuery.error).detail}
              details={describeApiError(changesQuery.error).raw}
              onRetry={() => void changesQuery.refetch()}
            />
          )}

          {changesQuery.isLoading && (
            <SkeletonGroup>
              <Stack gap="sm">
                <Skeleton variant="rect" height={64} />
                <Skeleton variant="rect" height={64} />
              </Stack>
            </SkeletonGroup>
          )}

          {!changesQuery.isLoading && !changesQuery.error && changes.length === 0 && (
            <EmptyState
              illustration="dashboard"
              variant="flat"
              heading={t("timeUpgrades.changes.emptyHeading")}
              description={t("timeUpgrades.changes.emptyDescription")}
            />
          )}

          {changes.length > 0 && (
            <ul className={styles.changeList} data-testid="time-upgrade-changes-list">
              {changes.map(renderChange)}
            </ul>
          )}
        </Stack>
      </Drawer>
    </>
  );
}
