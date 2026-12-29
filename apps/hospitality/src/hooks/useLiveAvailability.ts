import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AVAILABILITY_CONFIG_QUERY_KEY, AVAILABILITY_DAYS_QUERY_KEY } from "./useAvailability.js";
import { useSSEEventListener, useSSEStatus } from "./useSSESync.js";

/**
 * Keeps closures, pauses and the waitlist's open state current on a screen that stays open all
 * service (#14959). For screens that show availability, not ones that edit it: an editor saves its
 * draft against the loaded version, so a quiet refresh would hide a colleague's change.
 */
export function useLiveAvailability(): void {
  const queryClient = useQueryClient();
  const { isConnected } = useSSEStatus();
  const droppedRef = useRef(false);

  const reread = () => {
    for (const key of [AVAILABILITY_CONFIG_QUERY_KEY, AVAILABILITY_DAYS_QUERY_KEY]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  useSSEEventListener((event) => {
    if (event.type === "availability:changed") reread();
  });

  // The stream has no replay, so whatever changed while it was down has to be read again.
  useEffect(() => {
    if (isConnected && droppedRef.current) reread();
    droppedRef.current = !isConnected;
  });
}
