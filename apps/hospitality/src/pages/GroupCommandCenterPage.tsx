import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import type { Venue, VenueGroupTonightVenue } from "@mbe/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Heading,
  Skeleton,
  SkeletonGroup,
  Stat,
  Text,
} from "@mattbutlerengineering/rialto";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useAvailabilityDays } from "../hooks/useAvailability.js";
import { useGroupTonight } from "../hooks/useGroupTonight.js";
import { useNow } from "../hooks/useNow.js";
import { describeApiError } from "../lib/describe-api-error.js";
import {
  formatCount,
  formatCurrencyFromCents,
  formatInstant,
  formatServiceDate,
} from "../utils/format.js";
import { deriveVenueOpenState, openStateOnDay } from "../utils/venueOpenState.js";
import styles from "./GroupCommandCenterPage.module.css";

type DrillInPath = "/host" | "/timeline" | "/briefing";

function formatGroupDepositExposure(
  venues: readonly VenueGroupTonightVenue[],
  locale: string
): string {
  const byCurrency = new Map<string, number>();
  for (const venue of venues) {
    const code = venue.currencyCode.toUpperCase();
    byCurrency.set(code, (byCurrency.get(code) ?? 0) + venue.openDepositExposureCents);
  }
  if (byCurrency.size === 0) return formatCurrencyFromCents(0, "USD", locale);
  return [...byCurrency.entries()]
    .map(([code, cents]) => formatCurrencyFromCents(cents, code, locale))
    .join(" · ");
}

function GroupLoadingSkeleton() {
  return (
    <SkeletonGroup>
      <div className={styles.skeletonStats}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className={styles.skeletonStat} />
        ))}
      </div>
      <div className={styles.skeletonCards}>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} variant="card" className={styles.skeletonCard} />
        ))}
      </div>
    </SkeletonGroup>
  );
}

interface VenueStatusBadgeProps {
  readonly row: VenueGroupTonightVenue;
  readonly venueRecord: Venue | undefined;
  readonly now: Date;
}

function VenueStatusBadge({ row, venueRecord, now }: VenueStatusBadgeProps) {
  const { t } = useTranslation();
  const days = useAvailabilityDays({
    venueId: row.venueId,
    from: row.serviceDate,
    to: row.serviceDate,
  });
  const day = days.data?.find((d) => d.serviceDate === row.serviceDate);

  const weeklyState = venueRecord
    ? deriveVenueOpenState({
        operatingHours: venueRecord.operatingHours,
        ianaTimezone: row.ianaTimezone,
        now,
      })
    : null;
  const openState = openStateOnDay({
    weekly: weeklyState,
    day,
    now,
    ianaTimezone: row.ianaTimezone,
  });

  if (openState?.state === "open") {
    return (
      <Badge variant="success" dot className={styles.statusBadge}>
        {t("groupCommandCenter.status.open")}
      </Badge>
    );
  }

  if (openState?.state === "opening-soon") {
    return (
      <Badge variant="warning" dot className={styles.statusBadge}>
        {t("groupCommandCenter.status.openingSoon")}
      </Badge>
    );
  }

  if (openState?.state === "closed") {
    return (
      <Badge variant="neutral" dot className={styles.statusBadge}>
        {t("groupCommandCenter.status.closed")}
      </Badge>
    );
  }

  return null;
}

interface VenueCardProps {
  readonly row: VenueGroupTonightVenue;
  readonly venueRecord: Venue | undefined;
  readonly now: Date;
  readonly locale: string;
  readonly onDrillIn: (venueId: string, path: DrillInPath) => void;
}

function VenueCard({ row, venueRecord, now, locale, onDrillIn }: VenueCardProps) {
  const { t } = useTranslation();
  const formattedServiceDate = formatServiceDate(row.serviceDate, locale);
  const depositFormatted = formatCurrencyFromCents(
    row.openDepositExposureCents,
    row.currencyCode,
    locale
  );

  return (
    <Card variant="flat" className={styles.venueCard} data-testid={`group-venue-card-${row.slug}`}>
      <div className={styles.venueHeader}>
        <div className={styles.venueTitleBlock}>
          <Heading level={3} size={6} className={styles.venueName}>
            {row.name}
          </Heading>
          <Text variant="caption" color="secondary">
            {t("groupCommandCenter.serviceDateLabel", { date: formattedServiceDate })}
          </Text>
        </div>
        <VenueStatusBadge row={row} venueRecord={venueRecord} now={now} />
      </div>

      <dl className={styles.metricsList}>
        <div className={styles.metricItem}>
          <dt className={styles.metricLabel}>
            <Text variant="caption">{t("groupCommandCenter.stats.bookedCovers")}</Text>
          </dt>
          <dd className={styles.metricValue}>
            <Text variant="body">{formatCount(row.bookedCovers, locale)}</Text>
          </dd>
        </div>

        <div className={styles.metricItem}>
          <dt className={styles.metricLabel}>
            <Text variant="caption">{t("groupCommandCenter.stats.seatedCovers")}</Text>
          </dt>
          <dd className={styles.metricValue}>
            <Text variant="body">{formatCount(row.seatedCovers, locale)}</Text>
          </dd>
        </div>

        <div className={styles.metricItem}>
          <dt className={styles.metricLabel}>
            <Text variant="caption">{t("groupCommandCenter.stats.completedCovers")}</Text>
          </dt>
          <dd className={styles.metricValue}>
            <Text variant="body">{formatCount(row.completedCovers, locale)}</Text>
          </dd>
        </div>

        <div className={styles.metricItem}>
          <dt className={styles.metricLabel}>
            <Text variant="caption">{t("groupCommandCenter.stats.activeWaitlist")}</Text>
          </dt>
          <dd className={styles.metricValue}>
            <Text variant="body">{formatCount(row.activeWaitlistCount, locale)}</Text>
            {row.maxEstimatedWaitMinutes !== null && (
              <Text variant="caption" className={styles.metricSub}>
                {" "}
                {t("groupCommandCenter.stats.longestWait", {
                  minutes: row.maxEstimatedWaitMinutes,
                })}
              </Text>
            )}
          </dd>
        </div>

        <div className={styles.metricItem}>
          <dt className={styles.metricLabel}>
            <Text variant="caption">{t("groupCommandCenter.stats.depositExposure")}</Text>
          </dt>
          <dd className={styles.metricValue}>
            <Text variant="body">{depositFormatted}</Text>
            {row.openDepositCount > 0 && (
              <Text variant="caption" className={styles.metricSub}>
                {" "}
                {t("groupCommandCenter.stats.openDeposits", { count: row.openDepositCount })}
              </Text>
            )}
          </dd>
        </div>

        <div className={styles.metricItem}>
          <dt className={styles.metricLabel}>
            <Text variant="caption">{t("groupCommandCenter.stats.lostDemand")}</Text>
          </dt>
          <dd className={styles.metricValue}>
            <Text variant="body">{formatCount(row.lostDemandMissesToday, locale)}</Text>
          </dd>
        </div>
      </dl>

      <div className={styles.actionsRow}>
        <Button
          variant="secondary"
          size="sm"
          aria-label={t("groupCommandCenter.actions.hostAria", { name: row.name })}
          onClick={() => onDrillIn(row.venueId, "/host")}
        >
          {t("groupCommandCenter.actions.host")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          aria-label={t("groupCommandCenter.actions.timelineAria", { name: row.name })}
          onClick={() => onDrillIn(row.venueId, "/timeline")}
        >
          {t("groupCommandCenter.actions.timeline")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          aria-label={t("groupCommandCenter.actions.briefingAria", { name: row.name })}
          onClick={() => onDrillIn(row.venueId, "/briefing")}
        >
          {t("groupCommandCenter.actions.briefing")}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Multi-Venue Group Command Center (`/group`, #13700). Shows live portfolio
 * totals and per-venue cards with 1-tap drill-in that switches VenueContext
 * before navigating to `/host`, `/timeline`, or `/briefing`.
 */
export function GroupCommandCenterPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { venues, selectedVenue, setVenueId } = useVenue();
  const now = useNow();

  const groupId = useMemo(() => {
    const requested = searchParams.get("groupId");
    if (requested) return requested;
    if (selectedVenue?.venueGroupId) return selectedVenue.venueGroupId;
    return venues.find((venue) => venue.venueGroupId !== null)?.venueGroupId ?? null;
  }, [searchParams, selectedVenue?.venueGroupId, venues]);

  const { data, isLoading, isFetching, error, refetch } = useGroupTonight(groupId);
  const loadFailure = error ? describeApiError(error) : null;

  const venuesById = useMemo(() => new Map(venues.map((venue) => [venue.id, venue])), [venues]);

  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const handleDrillIn = useCallback(
    (venueId: string, path: DrillInPath) => {
      setVenueId(venueId);
      navigate(path);
    },
    [setVenueId, navigate]
  );

  const locale = i18n.language;
  const formattedUpdatedAt = data
    ? formatInstant(data.asOf, { hour: "numeric", minute: "2-digit" }, locale)
    : null;

  const aside = groupId ? (
    <div className={styles.headerAside}>
      {formattedUpdatedAt && (
        <Text variant="caption" color="secondary" className={styles.updatedAt}>
          {t("groupCommandCenter.updatedAt", { time: formattedUpdatedAt })}
        </Text>
      )}
      <Button
        variant="secondary"
        size="sm"
        onClick={handleRetry}
        isLoading={isFetching}
        loadingText={t("groupCommandCenter.refreshing")}
      >
        {t("groupCommandCenter.refresh")}
      </Button>
    </div>
  ) : undefined;

  return (
    <>
      <PageHeader
        title={t("groupCommandCenter.title")}
        description={t("groupCommandCenter.description")}
        aside={aside}
      />

      <PageBody data-testid="primary-content">
        {!groupId && (
          <EmptyState
            illustration="group"
            heading={t("groupCommandCenter.emptyGroup.heading")}
            description={t("groupCommandCenter.emptyGroup.description")}
            action={
              <Button variant="secondary" onClick={() => navigate("/dashboard")}>
                {t("groupCommandCenter.emptyGroup.action")}
              </Button>
            }
          />
        )}

        {groupId && loadFailure && (
          <ErrorRetryBanner
            title={t("groupCommandCenter.loadFailed")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={handleRetry}
          />
        )}

        {groupId && isLoading && !data && <GroupLoadingSkeleton />}

        {groupId && data && data.venues.length === 0 && (
          <EmptyState
            illustration="group"
            heading={t("groupCommandCenter.emptyVenues.heading")}
            description={t("groupCommandCenter.emptyVenues.description")}
          />
        )}

        {groupId && data && data.venues.length > 0 && (
          <>
            <section aria-labelledby="group-totals-heading">
              <Heading
                level={2}
                size={5}
                id="group-totals-heading"
                className={styles.sectionHeading}
              >
                {t("groupCommandCenter.totalsHeading")}
              </Heading>
              <div className={styles.statsGrid}>
                <div className={styles.statTile}>
                  <Stat
                    size="sm"
                    className={styles.stat}
                    label={t("groupCommandCenter.stats.bookedCovers")}
                    value={formatCount(data.totals.bookedCovers, locale)}
                  />
                </div>
                <div className={styles.statTile}>
                  <Stat
                    size="sm"
                    className={styles.stat}
                    label={t("groupCommandCenter.stats.seatedCovers")}
                    value={formatCount(data.totals.seatedCovers, locale)}
                  />
                </div>
                <div className={styles.statTile}>
                  <Stat
                    size="sm"
                    className={styles.stat}
                    label={t("groupCommandCenter.stats.completedCovers")}
                    value={formatCount(data.totals.completedCovers, locale)}
                  />
                </div>
                <div className={styles.statTile}>
                  <Stat
                    size="sm"
                    className={styles.stat}
                    label={t("groupCommandCenter.stats.activeWaitlist")}
                    value={formatCount(data.totals.activeWaitlistCount, locale)}
                  />
                  {data.totals.maxEstimatedWaitMinutes !== null && (
                    <Text variant="caption" color="secondary" className={styles.statMeta}>
                      {t("groupCommandCenter.stats.longestWait", {
                        minutes: data.totals.maxEstimatedWaitMinutes,
                      })}
                    </Text>
                  )}
                </div>
                <div className={styles.statTile}>
                  <Stat
                    size="sm"
                    className={styles.stat}
                    label={t("groupCommandCenter.stats.depositExposure")}
                    value={formatGroupDepositExposure(data.venues, locale)}
                  />
                  <Text variant="caption" color="secondary" className={styles.statMeta}>
                    {t("groupCommandCenter.stats.openDeposits", {
                      count: data.totals.openDepositCount,
                    })}
                  </Text>
                </div>
                <div className={styles.statTile}>
                  <Stat
                    size="sm"
                    className={styles.stat}
                    label={t("groupCommandCenter.stats.lostDemand")}
                    value={formatCount(data.totals.lostDemandMissesToday, locale)}
                  />
                </div>
              </div>
            </section>

            <section aria-labelledby="group-venues-heading">
              <Heading
                level={2}
                size={5}
                id="group-venues-heading"
                className={styles.sectionHeading}
              >
                {t("groupCommandCenter.venuesHeading")}
              </Heading>
              <div className={styles.venueGrid}>
                {data.venues.map((row) => (
                  <VenueCard
                    key={row.venueId}
                    row={row}
                    venueRecord={venuesById.get(row.venueId)}
                    now={now}
                    locale={locale}
                    onDrillIn={handleDrillIn}
                  />
                ))}
              </div>
            </section>
          </>
        )}
      </PageBody>
    </>
  );
}
