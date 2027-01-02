import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { EmptyState } from "@mattbutlerengineering/rialto";
import { TimelineSkeleton } from "../components/timeline";
import { RehearsalTimeline } from "../components/rehearsal/RehearsalTimeline.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { useVenue } from "../contexts/VenueContext.js";
import { useIsHost } from "../hooks/useIsManager.js";
import { useNow } from "../hooks/useNow.js";
import { useTables } from "../hooks/useTables.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { deviceDate } from "../utils/service-day.js";
import styles from "./TimelinePage.module.css";
import { availabilityPath } from "../components/availability/availability-address.js";

/**
 * Rehearsal mode (`?rehearsal=true`, Dress Rehearsal): the floor plan's tables are read, then a
 * client-side simulated service fills the grid. It mounts none of the live page's data or
 * mutation hooks, so it cannot write to the API.
 */
export function RehearsalTimelinePage() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const isHost = useIsHost();
  const now = useNow();
  const {
    data: tables,
    isLoading,
    error,
    refetch,
  } = useTables({
    venueId: selectedVenueId ?? undefined,
    enabled: !!selectedVenueId,
  });

  const loadFailure = error && !tables ? describeApiError(error, t) : null;

  return (
    <div className={styles.root}>
      <PageHeader title={t("timeline.page.title")} description={t("timeline.page.description")} />
      <PageBody layout="fill">
        <div className={styles.content} data-testid="primary-content">
          <div className={styles.timelineArea}>
            {loadFailure ? (
              <ErrorRetryBanner
                title={t("timeline.page.loadBanner")}
                error={loadFailure.detail}
                details={loadFailure.raw}
                onRetry={() => void refetch()}
              />
            ) : isLoading || !tables ? (
              <TimelineSkeleton />
            ) : tables.length === 0 ? (
              <EmptyState
                illustration="timeline"
                variant="flat"
                heading={t("timeline.page.noTablesHeading")}
                description={
                  isHost ? t("floorPlan.askManager") : t("timeline.page.noTablesDescription")
                }
                action={
                  isHost ? undefined : (
                    <Link
                      to={availabilityPath({ view: "floorPlans" })}
                      className={styles.emptyStateLink}
                    >
                      {t("timeline.page.floorPlans")}
                    </Link>
                  )
                }
              />
            ) : (
              <RehearsalTimeline tables={tables} date={deviceDate(now)} />
            )}
          </div>
        </div>
      </PageBody>
    </div>
  );
}
