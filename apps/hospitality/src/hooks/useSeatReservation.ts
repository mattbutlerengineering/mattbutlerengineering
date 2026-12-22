import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TABLE_VALID_TRANSITIONS, type Reservation, type Table } from "@mbe/types";
import { isSeatableStatus } from "../utils/seating.js";
import { useApiClient } from "./useApiClient.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";
import { TABLES_QUERY_KEY } from "./useTables.js";

function statusOf(error: unknown): number | undefined {
  return (error as { problemDetails?: { status?: number } } | null)?.problemDetails?.status;
}

export type SeatReservationOutcome =
  | { kind: "seated"; reservation: Reservation }
  /** The reservation is cancelled, a no-show or completed; nothing was written. */
  | { kind: "not-seatable" }
  /** The table cannot take a party now (or refused it); nothing further was written. */
  | { kind: "table-unavailable"; error?: unknown }
  /** The server already moved this reservation past the state we tried to set. */
  | { kind: "already-seated"; error: unknown }
  | { kind: "failed"; error: unknown }
  /** A seating is already in flight; this call did nothing. */
  | { kind: "in-flight" };

/**
 * Seats an arriving reservation at the chosen table (reassigning `tableId` first when it differs
 * from the reservation's current table), then confirms (only when PENDING), then sets the table to
 * OCCUPIED, as `seatGuest` does on the timeline. Reassign and confirm are sent as separate PATCHes
 * because the backend rejects combining `status` with `tableId`. Returns a typed outcome instead of
 * throwing, refuses before any write when the row or table is stale, and ignores a second call
 * while one is in flight.
 */
export function useSeatReservation() {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const inFlight = useRef(false);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: [RESERVATIONS_QUERY_KEY] });
    void queryClient.invalidateQueries({ queryKey: [TABLES_QUERY_KEY] });
  }, [queryClient]);

  const seat = useCallback(
    async (
      reservation: Reservation,
      table: (Pick<Table, "status"> & { id?: string }) | undefined
    ): Promise<SeatReservationOutcome> => {
      if (inFlight.current) return { kind: "in-flight" };
      if (!isSeatableStatus(reservation)) return { kind: "not-seatable" };
      if (table && !TABLE_VALID_TRANSITIONS[table.status].includes("OCCUPIED")) {
        refresh();
        return { kind: "table-unavailable" };
      }
      const targetTableId = table?.id ?? reservation.tableId;
      const needsReassign = targetTableId !== reservation.tableId;
      inFlight.current = true;
      let confirming = false;
      try {
        let current = reservation;
        if (needsReassign) {
          current = await api.reservations.update(reservation.id, { tableId: targetTableId });
        }
        if (reservation.status === "PENDING") {
          confirming = true;
          current = await api.reservations.update(reservation.id, { status: "CONFIRMED" });
          confirming = false;
        }
        await api.tables.updateStatus(targetTableId, "OCCUPIED", reservation.id);
        refresh();
        return { kind: "seated", reservation: current };
      } catch (error) {
        refresh();
        if (statusOf(error) === 409) {
          return confirming
            ? { kind: "already-seated", error }
            : { kind: "table-unavailable", error };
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
