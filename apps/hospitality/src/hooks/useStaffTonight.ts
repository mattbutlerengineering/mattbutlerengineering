import type { AvailabilityBlock, AvailabilityConfigV2, AvailabilityDaySummary } from "@mbe/types";
import { useAvailabilityDays } from "./useAvailability.js";
import { useAvailabilityConfigV2 } from "./useAvailabilityV2.js";
import { useNow } from "./useNow.js";
import { useVenueFormat } from "./useVenueFormat.js";
import { currentServiceDate } from "../utils/current-service-date.js";

const NO_BLOCKS: readonly AvailabilityBlock[] = [];

export interface StaffTonight {
  /** The service day "tonight" means now; `null` until the venue's config has loaded. */
  readonly serviceDate: string | null;
  /** The venue's whole V2 config, to place a typed time on its service day; `null` until loaded. */
  readonly config: AvailabilityConfigV2 | null;
  /** Every availability block of the venue, for the staff surfaces that read Tonight changes. */
  readonly blocks: readonly AvailabilityBlock[];
  /** The service day's waitlist is closed (`bookingOpen.waitlist`); false until known. */
  readonly waitlistClosed: boolean;
  /** The service day's summary (hours, closure bands); `null` until it has loaded. */
  readonly summary: AvailabilityDaySummary | null;
  /** `error` only when nothing is loaded to show; a failed refresh over data stays `ready`. */
  readonly readStatus: "loading" | "error" | "ready";
  /** Retries the read that failed (the config first, else the day). */
  readonly refetch: () => void;
}

/**
 * What staff surfaces need to know about tonight, from the config and day summary the app
 * already loads: the service day (not the calendar date, which runs ahead after midnight),
 * the availability blocks, and whether the waitlist is closed. Failures read as "open", so a
 * failed read never locks staff out: the server is the final guard.
 */
export function useStaffTonight(venueId: string | null | undefined): StaffTonight {
  const { timeZone } = useVenueFormat();
  const now = useNow();
  const config = useAvailabilityConfigV2({ venueId: venueId ?? null });
  const state = config.data ?? null;
  const serviceDate = state && timeZone ? currentServiceDate(state.config, timeZone, now) : null;
  const days = useAvailabilityDays({
    venueId: venueId ?? null,
    from: serviceDate ?? "",
    to: serviceDate ?? "",
    enabled: serviceDate !== null,
  });
  const summary = days.data?.find((day) => day.serviceDate === serviceDate) ?? null;
  // A refresh that fails over data already loaded keeps showing it.
  const failed = (!config.data && config.error) || (!summary && days.error);
  return {
    serviceDate,
    config: state?.config ?? null,
    blocks: state?.config.availabilityBlocks ?? NO_BLOCKS,
    waitlistClosed: summary ? !summary.bookingOpen.waitlist : false,
    summary,
    readStatus: failed ? "error" : summary ? "ready" : "loading",
    refetch: () => {
      if (!config.data && config.error) void config.refetch();
      else void days.refetch();
    },
  };
}
