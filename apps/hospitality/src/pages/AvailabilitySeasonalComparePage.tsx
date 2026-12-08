import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { Skeleton, Text } from "@mattbutlerengineering/rialto";
import { availabilityPath } from "../components/availability/availability-address.js";
import { CompareServices } from "../components/availability/CompareServices.js";
import { ScheduleDraftGuard } from "../components/availability/ScheduleFormParts.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import styles from "./AvailabilitySeasonalListPage.module.css";

/**
 * `availability/seasonal/compare` (availability-hub E4.7): one service across every set of hours,
 * edited in one place. Managers only; the route sends a Host to the hub. Leaving with rows edited
 * but not saved asks first.
 */
export function AvailabilitySeasonalComparePage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const navigate = useNavigate();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);
  const [dirty, setDirty] = useState(false);
  const { venueId, state, serviceDate, load, loadError, refreshError } = scope;
  const { refresh, today, timezone } = scope;

  let body;
  if (load === "noVenue") {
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
  } else if (load === "loading") {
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
      <PageHeader title={t("availabilityHub.routes.seasonalCompare")} />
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
