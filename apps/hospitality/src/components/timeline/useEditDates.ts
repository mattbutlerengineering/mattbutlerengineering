import { useEffect, useState } from "react";
import type { DateAvailability } from "@mbe/types";
import { useApiClient } from "../../hooks/useApiClient.js";
import { addDays } from "../../utils/service-day.js";

/** The dates route computes at most this many days past its start; today plus 59 fills it. */
const LOOKAHEAD_DAYS = 59;

/**
 * Per-date availability for the days ahead and the party size being typed, from the staff dates
 * route (closures, special-date closures and the booking window are already applied by the
 * engine). Null until an answer arrives and after any failure, including a client without the
 * route: the drawer then keeps a plain date input and the server's verdict on save is the only gate.
 * A party size that isn't a positive whole number keeps the last answer rather than asking.
 */
export function useEditDates(
  venueId: string | null | undefined,
  from: string,
  partySize: string,
  reservationId?: string
): DateAvailability[] | null {
  const api = useApiClient();
  const [dates, setDates] = useState<DateAvailability[] | null>(null);
  const size = /^\d+$/.test(partySize) ? parseInt(partySize, 10) : 0;

  useEffect(() => {
    if (!venueId || size < 1 || !from) return;
    let current = true;
    // Async wrapper: a missing route method rejects here instead of throwing inside the effect.
    (async () =>
      api.availability.getDates({
        venueId,
        startDate: from,
        endDate: addDays(from, LOOKAHEAD_DAYS),
        partySize: size,
        excludeReservationId: reservationId,
      }))()
      .then((result) => {
        if (current) setDates(result);
      })
      .catch(() => {
        if (current) setDates(null);
      });
    return () => {
      current = false;
    };
  }, [api, venueId, from, size, reservationId]);

  return size < 1 ? null : dates;
}
