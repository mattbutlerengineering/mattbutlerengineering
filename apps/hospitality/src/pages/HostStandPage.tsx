import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { EmptyState, Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useFloorPlans } from "../hooks/useFloorPlans.js";
import { useTables } from "../hooks/useTables.js";
import { useWaitlist } from "../hooks/useWaitlist.js";
import { useReservations } from "../hooks/useReservations.js";
import { useSSEStatus, useTableStatuses } from "../hooks/useSSESync.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { venueDate } from "../utils/service-day.js";
import { PageHeader } from "../components/PageHeader";
import { PageBody } from "../components/PageBody.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { OfflineBanner } from "../components/OfflineBanner.js";
import { FloorPlanCanvas } from "../components/floor-plan";
import { HostStandPanel } from "../components/host-stand/HostStandPanel.js";
import styles from "./HostStandPage.module.css";

const MINUTE_MS = 60_000;

/** Wall clock that re-renders once a minute. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Host Stand: one service view with the live floor plan centre stage and the waitlist and
 * next arrivals docked beside it. Read-only in this piece.
 */
export function HostStandPage() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const fmt = useVenueFormat();
  const now = useMinuteClock();
  const today = venueDate(now, fmt.timeZone);
  const enabled = !!selectedVenueId;
  const venueId = selectedVenueId ?? "";

  const plans = useFloorPlans({ venueId: selectedVenueId, enabled });
  const tables = useTables({ venueId: selectedVenueId ?? undefined, enabled });
  const waitlist = useWaitlist({ venueId });
  const reservations = useReservations({ venueId, date: today, enabled });
  const { statuses, isStale } = useTableStatuses();
  const { isConnected } = useSSEStatus();

  const queries = [plans, tables, waitlist, reservations];
  const failed = queries.find((q) => q.error);
  const loading = queries.some((q) => q.isLoading && q.data === undefined);

  const header = (
    <PageHeader
      title={t("hostStand.title")}
      description={t("hostStand.description")}
      aside={
        <Text variant="label" color="primary" data-testid="host-stand-clock">
          {fmt.formatInstant(now, { hour: "numeric", minute: "2-digit" })}
        </Text>
      }
    />
  );

  if (loading) {
    return (
      <>
        {header}
        <PageBody>
          <div data-testid="host-stand-loading">
            <SkeletonGroup>
              <Skeleton variant="card" width="100%" height={320} />
              <Skeleton variant="card" width="100%" height={120} />
            </SkeletonGroup>
          </div>
        </PageBody>
      </>
    );
  }

  const plan = plans.data?.find((p) => p.isActive);
  const planTables = (tables.data ?? []).filter((table) => table.floorPlanId === plan?.id);

  return (
    <>
      {header}
      <PageBody>
        {(reservations.isFromCache || !isConnected) && (
          <OfflineBanner lastSyncedAt={reservations.lastSyncedAt} />
        )}
        {failed?.error && (
          <ErrorRetryBanner
            title={t("hostStand.loadFailed")}
            error={describeApiError(failed.error).detail}
            details={describeApiError(failed.error).raw}
            onRetry={() => void Promise.all(queries.map((q) => q.refetch()))}
          />
        )}
        <div className={styles.layout}>
          <div className={styles.plan}>
            {plan && planTables.length > 0 ? (
              <FloorPlanCanvas
                floorPlan={plan}
                tables={planTables}
                onTableMove={noop}
                onTableSelect={noop}
                selectedTableId={null}
                readOnly
                tableStatuses={statuses}
                isStale={isStale}
                sections={[]}
                walls={plan.layoutJson.walls}
              />
            ) : (
              <EmptyState
                heading={t("hostStand.noPlan.heading")}
                description={t("hostStand.noPlan.description")}
                action={
                  <Link to="/floor-plans" className={styles.link}>
                    {t("hostStand.noPlan.action")}
                  </Link>
                }
              />
            )}
          </div>
          <HostStandPanel
            now={now}
            waitlist={waitlist.data ?? []}
            reservations={reservations.data ?? []}
          />
        </div>
      </PageBody>
    </>
  );
}

function noop() {}
