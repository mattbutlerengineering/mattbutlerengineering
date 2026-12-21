import { useEffect, useMemo, useRef, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { Button, Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import {
  availabilityPath,
  readSpecialDatesEditDate,
} from "../components/availability/availability-address.js";
import {
  SpecialDatesTab,
  type SpecialDatesTabHandle,
} from "../components/availability/SpecialDatesTab.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useVenueFloorPlanSections } from "../hooks/useFloorPlans.js";
import { useAvailabilityScope, type AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import styles from "./AvailabilitySpecialDatesPage.module.css";

/**
 * `availability/special-dates` (#9944 S2c): the special dates and holidays list, a page of its own
 * instead of a tab of the old Availability page. A Host reads it; the edit controls are a
 * Manager's.
 */
export function AvailabilitySpecialDatesPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const tab = useRef<SpecialDatesTabHandle>(null);
  // The page's one primary (ADR-046), only once the list it opens the sheet on has mounted.
  const canAdd = scope.isManager && scope.venueId !== null && scope.state !== null;
  return (
    <div className={styles.page}>
      <PageHeader
        title={t("availabilityHub.routes.specialDates")}
        aside={
          canAdd ? (
            <Button variant="primary" onClick={() => tab.current?.openAdd()}>
              {t("availabilitySpecial.add.open")}
            </Button>
          ) : undefined
        }
        asideBesideTitle
      />
      <SpecialDatesBody scope={scope} tabRef={tab} />
    </div>
  );
}

AvailabilitySpecialDatesPage.displayName = "AvailabilitySpecialDatesPage";

/** Below the header: no venue, the load failure, loading, or the list. */
function SpecialDatesBody({
  scope,
  tabRef,
}: {
  readonly scope: AvailabilityScope;
  readonly tabRef: Ref<SpecialDatesTabHandle>;
}) {
  const { t } = useTranslation();
  // `refreshError`: the list's drawers offer Retry (`onStale`) beside it.
  const { venueId, state, load, loadError, refreshError, refresh } = scope;
  const sections = useVenueFloorPlanSections({ venueId: venueId ?? "" });
  const sectionNames = useMemo(
    () => new Map((sections.data ?? []).map((section) => [section.id, section.name])),
    [sections.data]
  );
  const navigate = useNavigate();
  const location = useLocation();
  const initialEditDate = readSpecialDatesEditDate(location);
  if (load === "noVenue") {
    return (
      <Text variant="body" color="secondary">
        {t("availability.noVenue")}
      </Text>
    );
  }
  if (load === "error") {
    return (
      <ErrorRetryBanner
        title={t("availability.loadError")}
        error={loadError ?? t("availabilityHub.hub.loadErrorDetail")}
        onRetry={refresh}
      />
    );
  }
  if (load === "loading") {
    return (
      <div role="status" aria-label={t("availabilityHub.routes.specialDates")}>
        <SkeletonGroup>
          <Skeleton variant="text" lines={4} />
        </SkeletonGroup>
      </div>
    );
  }
  return (
    <SpecialDatesTab
      ref={tabRef}
      venueId={venueId}
      state={state}
      timezone={scope.timezone}
      today={scope.today}
      onStale={refresh}
      reloadError={refreshError}
      isManager={scope.isManager}
      sectionNames={sectionNames}
      initialEditDate={initialEditDate}
      onOpenDay={(date) => void navigate(availabilityPath({ view: "calendar", date }))}
    />
  );
}
