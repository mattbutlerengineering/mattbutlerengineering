import { useEffect, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SseEventName } from "@mbe/types";
import { AVAILABILITY_CONFIG_QUERY_KEY, AVAILABILITY_DAYS_QUERY_KEY } from "./useAvailability.js";
import { OPEN_TIMES_QUERY_KEY } from "./useOpenTimes.js";
import { STAFF_BOOKING_CHECK_QUERY_KEY } from "./useStaffBookingCheck.js";
import { useSSEEventListener, useSSEStatus } from "./useSSESync.js";

/** The new-booking form's open times and its check of the chosen table. */
const BOOKING_FORM_KEYS = [OPEN_TIMES_QUERY_KEY, STAFF_BOOKING_CHECK_QUERY_KEY];

/** The config and day summaries, and what the new-booking form works out from them. */
const AVAILABILITY_READ_KEYS = [
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  ...BOOKING_FORM_KEYS,
];

/** What takes a time or gives one back: the form's answers move, the config does not (#15008). */
const BOOKING_EVENTS: ReadonlySet<SseEventName> = new Set([
  "reservation:created",
  "reservation:updated",
  "reservation:cancelled",
  "hold:created",
  "hold:released",
  "hold:confirmed",
]);

function reread(
  client: QueryClient,
  keys: readonly string[],
  options?: { cancelRefetch: boolean }
) {
  for (const key of keys) {
    void client.invalidateQueries({ queryKey: [key] }, options);
  }
}

/**
 * Keeps closures, pauses and the waitlist's open state current on a screen that stays open all
 * service (#14959), and the new-booking form's answers as bookings come and go. For screens that show availability, not ones that edit it: an editor saves its
 * draft against the loaded version, so a quiet refresh would hide a colleague's change.
 */
export function useLiveAvailability(): void {
  const queryClient = useQueryClient();
  const { isConnected } = useSSEStatus();
  const droppedRef = useRef(false);

  useSSEEventListener((event) => {
    if (event.type === "availability:changed") reread(queryClient, AVAILABILITY_READ_KEYS);
    else if (BOOKING_EVENTS.has(event.type)) reread(queryClient, BOOKING_FORM_KEYS);
  });

  // Nothing listened while staff were on another page, so what is cached may be out of date. A
  // first read already under way is left to finish.
  useEffect(() => {
    reread(queryClient, AVAILABILITY_READ_KEYS, { cancelRefetch: false });
  }, [queryClient]);

  // The stream has no replay, so whatever changed while it was down has to be read again.
  useEffect(() => {
    if (isConnected && droppedRef.current) reread(queryClient, AVAILABILITY_READ_KEYS);
    droppedRef.current = !isConnected;
  });
}
