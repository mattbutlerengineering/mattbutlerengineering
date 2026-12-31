import { useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation } from "react-router";
import { AvailabilityDialogHost } from "../components/availability/AvailabilityDialogHost.js";
import { StrandedRevertDialog } from "../components/availability/StrandedRevertDialog.js";
import { AvailabilityRail } from "../components/availability/rail/AvailabilityRail.js";
import { useSubnavSlot } from "../components/availability/rail/subnav-slot.js";
import {
  buildAvailabilityRail,
  selectedRailId,
} from "../components/availability/rail/availability-rail.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useAvailabilityConfigV2 } from "../hooks/useAvailabilityV2.js";
import { useFloorPlans } from "../hooks/useFloorPlans.js";
import { useAvailabilityDialogs } from "../hooks/useAvailabilityDialogs.js";
import { availabilityRead, type AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useAvailabilityUndo } from "../hooks/useAvailabilityUndo.js";
import { useManagerAccess } from "../hooks/useIsManager.js";
import { useNow } from "../hooks/useNow.js";
import { currentServiceDate } from "../utils/current-service-date.js";
import { venueDate } from "../utils/service-day.js";
import styles from "./AvailabilityLayout.module.css";

/**
 * Mounting an observer is what refetches a stale config (window focus does not here). Keyed by
 * screen, so opening one does, without each page reading the config again.
 */
function ReadOnOpen({ venueId }: { readonly venueId: string | null }) {
  useAvailabilityConfigV2({ venueId });
  return null;
}

/**
 * The parent of every Availability route: it reads what the children share, once, and hands it
 * down through the outlet (`useAvailabilityScope()`). It also owns Undo, so the offer outlives the
 * child that saved, and the dialog that lists the bookings blocking a refused one. It hosts the
 * Close and Pause dialogs over any child, from `?close=` and `?pause=1` (`openClose`, `openPause`).
 *
 * It renders no page chrome. Its one piece of navigation, the rail (#9944), goes into the app
 * sidebar's Availability panel (#10645), so the page keeps its full width. Each child renders its own header and says itself when the config failed to load, so the layout
 * showing either would show it twice. The scope says where the read stands (`load`,
 * `rolePending`) and each child words it.
 */
export function AvailabilityLayout() {
  const { t } = useTranslation();
  const { selectedVenueId, selectedVenue } = useVenue();
  const timezone = selectedVenue?.ianaTimezone ?? "";
  const now = useNow();
  const today = venueDate(now, timezone);
  const config = useAvailabilityConfigV2({ venueId: selectedVenueId });
  const { isManager, isPending: rolePending } = useManagerAccess();
  const { refetch } = config;
  const offer = useAvailabilityUndo();
  // A string, so the scope keeps one identity while the clock moves within a service date. After
  // midnight on an overnight venue last night is still running (#8688), as on the map.
  const serviceDate =
    config.data && timezone ? currentServiceDate(config.data.config, timezone, now) : today;
  const read = useMemo(
    () =>
      availabilityRead({
        venueId: selectedVenueId,
        data: config.data,
        error: config.error,
        serviceDate,
        t,
      }),
    [selectedVenueId, config.data, config.error, serviceDate, t]
  );

  // `refresh` and `offerUndo` keep one identity for the life of the layout, so a child can list
  // them (or the scope) as a dependency. They read what the hooks returned on the latest render.
  const latest = useRef({ refetch, offer, venueId: selectedVenueId });
  useEffect(() => {
    latest.current = { refetch, offer, venueId: selectedVenueId };
  });
  const refresh = useCallback<AvailabilityScope["refresh"]>(
    () => void latest.current.refetch(),
    []
  );
  const offerUndo = useCallback<AvailabilityScope["offerUndo"]>((title, saved) => {
    const { venueId } = latest.current;
    // A save is made against a venue, so one is selected whenever there is a save to undo.
    if (venueId) latest.current.offer({ venueId, title, saved });
  }, []);
  const location = useLocation();
  const subnav = useSubnavSlot();
  const floorPlans = useFloorPlans({ venueId: selectedVenueId });
  const railConfig = read.state?.config ?? null;
  const rail = useMemo(
    () =>
      buildAvailabilityRail({
        venueId: selectedVenueId,
        config: railConfig,
        // A regular week replaced before this service date is not listed.
        serviceDate,
        floorPlans: floorPlans.data ?? null,
        isManager,
      }),
    [selectedVenueId, railConfig, serviceDate, floorPlans.data, isManager]
  );
  const selectedId = selectedRailId(rail, location);
  const dialogs = useAvailabilityDialogs();
  const { openClose, openPause } = dialogs;

  const scope = useMemo<AvailabilityScope>(
    () => ({
      ...read,
      timezone,
      today,
      isManager,
      rolePending,
      refresh,
      offerUndo,
      openClose,
      openPause,
    }),
    [read, timezone, today, isManager, rolePending, refresh, offerUndo, openClose, openPause]
  );
  return (
    <>
      <Outlet context={scope} />
      <ReadOnOpen key={location.pathname} venueId={selectedVenueId} />
      {/* The rail stays on the canvas editor too: it is in the sidebar, so it takes no canvas width. */}
      {subnav?.slot &&
        createPortal(
          <AvailabilityRail groups={rail} selectedId={selectedId} onPick={subnav.onPick} />,
          subnav.slot
        )}
      <div className={styles.dialogs}>
        <AvailabilityDialogHost scope={scope} dialogs={dialogs} />
        {/* Last: a top-level Dialog stacks by document order, so a refused Undo's list paints
            above a Close or Pause dialog the host has open, and above any child's drawer. */}
        <StrandedRevertDialog />
      </div>
    </>
  );
}

AvailabilityLayout.displayName = "AvailabilityLayout";
