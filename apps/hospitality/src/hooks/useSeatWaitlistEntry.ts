import { useCallback, useRef } from "react";
import type { Reservation } from "@mbe/types";
import { useApiClient } from "./useApiClient.js";
import { useRefreshWaitlist } from "./useWaitlist.js";

/** Problem `type` the walk-in route answers a 409 with when its waitlist party is already seated. */
const WAITLIST_ENTRY_NOT_WAITING = "urn:mbe:problem:waitlist-entry-not-waiting";

function isWaitlistEntryNotWaiting(error: unknown): boolean {
  const details = (error as { problemDetails?: { type?: unknown } } | null)?.problemDetails;
  return details?.type === WAITLIST_ENTRY_NOT_WAITING;
}

function statusOf(error: unknown): number | undefined {
  return (error as { problemDetails?: { status?: number } } | null)?.problemDetails?.status;
}

export interface SeatWaitlistRequest {
  entryId: string;
  guestName: string;
  partySize: number;
  tableId: string;
  /** Seat them on every table of this join (#15075). */
  combinationId?: string;
  venueId: string;
}

export type SeatOutcome =
  | { kind: "seated"; reservation: Reservation }
  /** Another device seated this party first; nothing was written here. */
  | { kind: "already-seated"; error: unknown }
  /** The table was taken or refused the party; nothing was written. */
  | { kind: "table-unavailable"; error: unknown }
  | { kind: "failed"; error: unknown }
  /** A seating is already in flight; this call did nothing. */
  | { kind: "in-flight" };

/**
 * Seats a waitlist party at a table through the one walk-in write (the server marks the entry
 * seated in the same transaction, #9606). Returns a typed outcome instead of throwing, and
 * ignores a second call while one is in flight so a double tap sends one request.
 */
export function useSeatWaitlistEntry() {
  const api = useApiClient();
  const refresh = useRefreshWaitlist();
  const inFlight = useRef(false);

  const seat = useCallback(
    async (request: SeatWaitlistRequest): Promise<SeatOutcome> => {
      if (inFlight.current) return { kind: "in-flight" };
      inFlight.current = true;
      try {
        const reservation = await api.reservations.walkIn({
          partySize: request.partySize,
          tableId: request.tableId,
          ...(request.combinationId ? { combinationId: request.combinationId } : {}),
          venueId: request.venueId,
          guestName: request.guestName,
          waitlistEntryId: request.entryId,
        });
        refresh();
        return { kind: "seated", reservation };
      } catch (error) {
        if (isWaitlistEntryNotWaiting(error)) {
          refresh();
          return { kind: "already-seated", error };
        }
        if (statusOf(error) === 409) {
          // This screen still showed the table as free: read the tables again.
          refresh();
          return { kind: "table-unavailable", error };
        }
        return { kind: "failed", error };
      } finally {
        inFlight.current = false;
      }
    },
    [api, refresh]
  );

  return { seat };
}
