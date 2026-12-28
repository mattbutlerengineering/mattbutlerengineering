import { useEffect, useState } from "react";
import type { TimeSlot } from "@mbe/types";
import { useApiClient } from "../../hooks/useApiClient.js";

interface DaySlots {
  date: string;
  slots: TimeSlot[];
}

/**
 * The availability engine's slots for the date and the party size being typed, from the same
 * route the booking flow reads. Null until an answer arrives, and after a failure: the drawer
 * then keeps its free entry and the server's verdict on save is the only gate. A party size
 * that isn't a positive whole number keeps the last answer rather than asking. `reservationId` is
 * left out of what is booked, so it does not block its own table (#14525). An answer for a
 * date the drawer has since left is never returned, so a new date never shows the old one's slots.
 */
export function useEditSlots(
  venueId: string | null | undefined,
  date: string,
  partySize: string,
  reservationId?: string
): TimeSlot[] | null {
  const api = useApiClient();
  const [answer, setAnswer] = useState<DaySlots | null>(null);
  const size = /^\d+$/.test(partySize) ? parseInt(partySize, 10) : 0;

  useEffect(() => {
    if (!venueId || size < 1 || !date) return;
    let current = true;
    api.availability
      .getTimeSlots({ venueId, date, partySize: size, excludeReservationId: reservationId })
      .then((result) => {
        if (current) setAnswer({ date, slots: result });
      })
      .catch(() => {
        if (current) setAnswer(null);
      });
    return () => {
      current = false;
    };
  }, [api, venueId, date, size, reservationId]);

  // No valid party size means no slot-derived options, not the last size's.
  return size < 1 || answer?.date !== date ? null : answer.slots;
}
