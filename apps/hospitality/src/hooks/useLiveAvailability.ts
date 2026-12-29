import { useEffect, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { AVAILABILITY_CONFIG_QUERY_KEY, AVAILABILITY_DAYS_QUERY_KEY } from "./useAvailability.js";
import { OPEN_TIMES_QUERY_KEY } from "./useOpenTimes.js";
import { STAFF_BOOKING_CHECK_QUERY_KEY } from "./useStaffBookingCheck.js";
import { useSSEEventListener, useSSEStatus } from "./useSSESync.js";

/** The config and day summaries, and what the new-booking form works out from them. */
const AVAILABILITY_READ_KEYS = [
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  OPEN_TIMES_QUERY_KEY,
  STAFF_BOOKING_CHECK_QUERY_KEY,
];

function rereadAvailability(client: QueryClient, options?: { cancelRefetch: boolean }) {
  for (const key of AVAILABILITY_READ_KEYS) {
    void client.invalidateQueries({ queryKey: [key] }, options);
  }
}

/**
 * Keeps closures, pauses and the waitlist's open state current on a screen that stays open all
 * service (#14959). For screens that show availability, not ones that edit it: an editor saves its
 * draft against the loaded version, so a quiet refresh would hide a colleague's change.
 */
export function useLiveAvailability(): void {
  const queryClient = useQueryClient();
  const { isConnected } = useSSEStatus();
  const droppedRef = useRef(false);

  useSSEEventListener((event) => {
    if (event.type === "availability:changed") rereadAvailability(queryClient);
  });

  // Nothing listened while staff were on another page, so what is cached may be out of date. A
  // first read already under way is left to finish.
  useEffect(() => {
    rereadAvailability(queryClient, { cancelRefetch: false });
  }, [queryClient]);

  // The stream has no replay, so whatever changed while it was down has to be read again.
  useEffect(() => {
    if (isConnected && droppedRef.current) rereadAvailability(queryClient);
    droppedRef.current = !isConnected;
  });
}
