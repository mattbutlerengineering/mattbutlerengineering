import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAvailabilityScope } from "../../hooks/useAvailabilityScope.js";
import { availabilityPath, readAvailabilityAddress } from "./availability-address.js";
import { AvailabilityHistoryPage } from "./AvailabilityHistoryPage.js";

/**
 * `availability/history` (availability-hub ux.md, "History"): the History page inside the
 * Availability layout. A Host reads it too, without Undo. View day opens the calendar on that
 * date as a step forward, so Back returns to History.
 */
export function AvailabilityHistoryRoute() {
  const { venueId, isManager, rolePending } = useAvailabilityScope();
  const navigate = useNavigate();
  const location = useLocation();
  const { from } = readAvailabilityAddress(location);
  const openDay = useCallback(
    (date: string) =>
      void navigate(availabilityPath({ view: "calendar", date, ...(from && { from }) })),
    [navigate, from]
  );
  const viewAllActivity = useCallback(
    () => void navigate("/activity?category=availability"),
    [navigate]
  );

  if (!venueId) return null;
  return (
    <AvailabilityHistoryPage
      venueId={venueId}
      // `undefined` while the role is read, so Undo is not offered before it is known.
      viewerRole={rolePending ? undefined : isManager ? "manager" : "host"}
      onOpenDay={openDay}
      onViewAllActivity={viewAllActivity}
    />
  );
}

AvailabilityHistoryRoute.displayName = "AvailabilityHistoryRoute";
