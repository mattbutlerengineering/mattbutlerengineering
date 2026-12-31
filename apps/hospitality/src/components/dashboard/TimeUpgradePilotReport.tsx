import { useTranslation } from "react-i18next";
import {
  Badge,
  Card,
  Divider,
  EmptyState,
  Heading,
  Skeleton,
  SkeletonGroup,
  Stack,
  Stat,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenueTimeUpgradeReport } from "../../hooks/useTimeUpgrades.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { formatCount } from "../../utils/format.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import styles from "./TimeUpgradePilotReport.module.css";

export interface TimeUpgradePilotReportProps {
  venueId: string | null;
  date: string | null;
  locale: string;
}

/**
 * Operator view of aggregate non-PII time-upgrade pilot outcomes (#13124).
 * Separates preferred-time matches, direct fills, subsequent reservations into
 * vacated slots, and completed covers (disjoint sum) with zero Guest PII.
 */
export function TimeUpgradePilotReport({ venueId, date, locale }: TimeUpgradePilotReportProps) {
  const { t } = useTranslation();
  const query = useVenueTimeUpgradeReport({
    venueId,
    from: date ?? undefined,
    to: date ?? undefined,
    enabled: Boolean(venueId && date),
  });

  if (!venueId || !date) return null;

  if (query.isLoading) {
    return (
      <section className={styles.section} aria-label={t("timeUpgrades.report.title")}>
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={180} />
        </SkeletonGroup>
      </section>
    );
  }

  if (query.error) {
    const failure = describeApiError(query.error);
    return (
      <section className={styles.section} aria-label={t("timeUpgrades.report.title")}>
        <ErrorRetryBanner
          title={t("timeUpgrades.report.loadError")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void query.refetch()}
        />
      </section>
    );
  }

  const report = query.data;
  if (!report) return null;

  const totalMatches =
    report.preferredTimeMatches.moved +
    report.preferredTimeMatches.observedMatch +
    report.preferredTimeMatches.observedNoMatch +
    report.preferredTimeMatches.noMatch +
    report.preferredTimeMatches.stale +
    report.preferredTimeMatches.skippedRecursion;
  const totalAuths =
    report.authorizations.active +
    report.authorizations.consumed +
    report.authorizations.withdrawn +
    report.authorizations.expired;
  const isEmpty =
    totalMatches === 0 &&
    totalAuths === 0 &&
    report.directFills === 0 &&
    report.subsequentReservations === 0 &&
    report.completedCovers.total === 0;
  if (isEmpty && report.timeUpgradeMode === "DISABLED") return null;

  return (
    <section
      className={styles.section}
      aria-labelledby="time-upgrade-report-heading"
      data-testid="time-upgrade-pilot-report"
    >
      <Card>
        <Stack gap="md">
          <Stack direction="row" justify="between" align="center">
            <Heading level={2} size={5} id="time-upgrade-report-heading">
              {t("timeUpgrades.report.title")}
            </Heading>
            <Badge
              size="sm"
              variant={
                report.timeUpgradeMode === "ACTIVE"
                  ? "accent"
                  : report.timeUpgradeMode === "OBSERVATION"
                    ? "warning"
                    : "neutral"
              }
            >
              {t(`timeUpgrades.mode.${report.timeUpgradeMode}`)}
            </Badge>
          </Stack>

          <Text variant="caption" color="secondary">
            {t("timeUpgrades.report.description")}
          </Text>

          {isEmpty ? (
            <EmptyState
              variant="flat"
              heading={t("timeUpgrades.report.emptyHeading")}
              description={t("timeUpgrades.report.emptyDescription")}
            />
          ) : (
            <Stack gap="md">
              <div className={styles.metricsGrid}>
                <Stat
                  size="md"
                  label={t("timeUpgrades.report.preferredMoved")}
                  value={formatCount(report.preferredTimeMatches.moved, locale)}
                />
                <Stat
                  size="md"
                  label={t("timeUpgrades.report.observedMatches")}
                  value={formatCount(report.preferredTimeMatches.observedMatch, locale)}
                />
                <Stat
                  size="md"
                  label={t("timeUpgrades.report.directFills")}
                  value={formatCount(report.directFills, locale)}
                />
                <Stat
                  size="md"
                  label={t("timeUpgrades.report.subsequentReservations")}
                  value={formatCount(report.subsequentReservations, locale)}
                />
              </div>

              <Divider spacing="compact" />

              <Stack gap="xs">
                <Text variant="label" color="secondary">
                  {t("timeUpgrades.report.completedCoversTitle")}
                </Text>
                <div className={styles.metricsGrid}>
                  <Stat
                    size="md"
                    label={t("timeUpgrades.report.coversTotal")}
                    value={formatCount(report.completedCovers.total, locale)}
                  />
                  <Stat
                    size="md"
                    label={t("timeUpgrades.report.coversUpgraded")}
                    value={formatCount(report.completedCovers.upgraded, locale)}
                  />
                  <Stat
                    size="md"
                    label={t("timeUpgrades.report.coversDirect")}
                    value={formatCount(report.completedCovers.direct, locale)}
                  />
                  <Stat
                    size="md"
                    label={t("timeUpgrades.report.coversSubsequent")}
                    value={formatCount(report.completedCovers.subsequent, locale)}
                  />
                </div>
              </Stack>

              <Divider spacing="compact" />

              <Stack gap="xs">
                <Text variant="label" color="secondary">
                  {t("timeUpgrades.report.authorizationsAndFollowUp")}
                </Text>
                <ul className={styles.bucketList}>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.authActive")}
                    </Text>
                    <Text variant="caption">
                      {formatCount(report.authorizations.active, locale)}
                    </Text>
                  </li>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.authConsumed")}
                    </Text>
                    <Text variant="caption">
                      {formatCount(report.authorizations.consumed, locale)}
                    </Text>
                  </li>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.authWithdrawn")}
                    </Text>
                    <Text variant="caption">
                      {formatCount(report.authorizations.withdrawn, locale)}
                    </Text>
                  </li>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.authExpired")}
                    </Text>
                    <Text variant="caption">
                      {formatCount(report.authorizations.expired, locale)}
                    </Text>
                  </li>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.notifPending")}
                    </Text>
                    <Text variant="caption">
                      {formatCount(
                        report.notifications.pending + report.notifications.processing,
                        locale
                      )}
                    </Text>
                  </li>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.notifSent")}
                    </Text>
                    <Text variant="caption">{formatCount(report.notifications.sent, locale)}</Text>
                  </li>
                  <li className={styles.bucketRow}>
                    <Text variant="caption" color="secondary">
                      {t("timeUpgrades.report.notifFailed")}
                    </Text>
                    <Text variant="caption">
                      {formatCount(report.notifications.failed, locale)}
                    </Text>
                  </li>
                </ul>
              </Stack>
            </Stack>
          )}
        </Stack>
      </Card>
    </section>
  );
}
