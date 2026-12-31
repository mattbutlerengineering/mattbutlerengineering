import { useCallback } from "react";
import { useVenue } from "../contexts/VenueContext.js";
import { stayMinutesAt } from "../utils/stay-minutes.js";
import { useAvailabilityConfigV2 } from "./useAvailabilityV2.js";
import { useVenueFormat } from "./useVenueFormat.js";

/** `stayMinutesAt` for the selected venue. */
export function useStayMinutes(): (start: Date, partySize: number) => number {
  const { selectedVenueId, selectedVenue } = useVenue();
  const { timeZone } = useVenueFormat();
  const config = useAvailabilityConfigV2({ venueId: selectedVenueId ?? null }).data?.config ?? null;
  const settings = selectedVenue?.settings;
  return useCallback(
    (start, partySize) => stayMinutesAt({ config, settings, timeZone }, start, partySize),
    [config, settings, timeZone]
  );
}
