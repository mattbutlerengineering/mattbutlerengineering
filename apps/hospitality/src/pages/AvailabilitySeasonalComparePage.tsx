import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { Skeleton, Text } from "@mattbutlerengineering/rialto";
import {
  availabilityPath,
  readAvailabilityAddress,
} from "../components/availability/availability-address.js";
import { CompareServices } from "../components/availability/CompareServices.js";
import { ScheduleDraftGuard } from "../components/availability/ScheduleFormParts.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useAvailabilityConfig } from "../hooks/useAvailability.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { currentServiceDate } from "../utils/current-service-date.js";
import styles from "./AvailabilitySeasonalListPage.module.css";

/**
 * `availability/seasonal/compare` (availability-hub E4.7): one service across every set of hours,
 * edited in one place. Managers only; the route sends a Host to the hub. Leaving with rows edited
 * but not saved asks first.
 */
export function AvailabilitySeasonalComparePage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const location = useLocation();
  const navigate = useNavigate();
  const { from } = readAvailabilityAddress(location);
  const list = availabilityPath({ view: "seasonal", ...(from && { from }) });
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);
  const config = useAvailabilityConfig({ venueId: scope.venueId });
  const refreshError = config.data && config.error ? describeApiError(config.error).detail : null;
  const [dirty, setDirty] = useState(false);
  const { venueId, state, load, loadError, refresh, today, timezone } = scope;
  const serviceDate = useMemo(
    () => (state ? currentServiceDate(state.config, timezone, new Date()) : today),
    [state, timezone, today]
  );

  let body;
  if (!venueId) {
    body = (
      <Text variant="body" color="secondary">
        {t("availability.noVenue")}
      </Text>
    );
  } else if (load === "error") {
    body = (
      <ErrorRetryBanner
        title={t("availability.loadError")}
        error={loadError ?? t("availabilityHub.hub.loadErrorDetail")}
        onRetry={refresh}
      />
    );
  } else if (state === null) {
    body = (
      <div role="status" aria-label={t("availabilityHub.seasonalEditor.loading")}>
        <Skeleton variant="text" lines={4} />
      </div>
    );
  } else {
    body = (
      <CompareServices
        venueId={venueId}
        state={state}
        timezone={timezone}
        today={today}
        serviceDate={serviceDate}
        onStale={refresh}
        refreshError={refreshError}
        onDirtyChange={setDirty}
        headingLevel={2}
        onEditSchedule={(scheduleId) =>
          void navigate(availabilityPath({ view: "seasonal", screen: "edit", scheduleId }))
        }
      />
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("availabilityHub.routes.seasonalCompare")}
        aside={
          <div className={styles.links}>
            <Link to={list} className={styles.link}>
              {t("availabilityHub.seasonalEditor.back")}
            </Link>
          </div>
        }
      />
      {body}
      <ScheduleDraftGuard
        dirty={dirty}
        asking={false}
        onDiscard={() => {}}
        onKeepEditing={() => {}}
      />
    </div>
  );
}

AvailabilitySeasonalComparePage.displayName = "AvailabilitySeasonalComparePage";
