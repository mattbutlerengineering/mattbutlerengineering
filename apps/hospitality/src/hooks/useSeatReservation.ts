import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Reservation, Table } from "@mbe/types";
import { canSeat, isSeatableStatus } from "../utils/seating.js";
import { useApiClient } from "./useApiClient.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";
import { TABLES_QUERY_KEY } from "./useTables.js";

function statusOf(error: unknown): number | undefined {
  return (error as { problemDetails?: { status?: number } } | null)?.problemDetails?.status;
}

export type SeatReservationOutcome =
  | { kind: "seated"; reservation: Reservation }
  /** The booking is cancelled, completed or a no-show; nothing was written. */
  | { kind: "not-seatable" }
  /** The party's table is not free (client check or server 409). */
  | { kind: "table-unavailable" }
  /** The booking changed under this host (server 409 on the confirm); nothing more was written. */
  | { kind: "already-seated" }
  | { kind: "failed"; error: unknown }
  /** A seating is already in flight; this call did nothing. */
  | { kind: "in-flight" };

/**
 * Seats an arriving reservation at its own table: confirm it only when PENDING, then mark the
 * table OCCUPIED (the same two calls as the timeline's `seatGuest`). Typed outcomes instead of
 * throws; a second call while one is in flight does nothing, so a double tap sends one request.
 */
export function useSeatReservation() {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const inFlight = useRef(false);

  const seat = useCallback(
    async (
      reservation: Reservation,
      table: Pick<Table, "status"> | undefined
    ): Promise<SeatReservationOutcome> => {
      if (inFlight.current) return { kind: "in-flight" };
      if (!isSeatableStatus(reservation)) return { kind: "not-seatable" };
      if (!reservation.tableId) return { kind: "failed", error: new Error("no table") };
      if (!canSeat(reservation, table)) return { kind: "table-unavailable" };
      inFlight.current = true;
      const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: [RESERVATIONS_QUERY_KEY] });
        void queryClient.invalidateQueries({ queryKey: [TABLES_QUERY_KEY] });
      };
      let step: "confirm" | "table" = "confirm";
      try {
        // The server state machine has no CONFIRMED -> CONFIRMED edge: only PENDING updates.
        const confirmed =
          reservation.status === "CONFIRMED"
            ? reservation
            : await api.reservations.update(reservation.id, { status: "CONFIRMED" });
        step = "table";
        await api.tables.updateStatus(reservation.tableId, "OCCUPIED");
        refresh();
        return { kind: "seated", reservation: confirmed };
      } catch (error) {
        refresh();
        if (statusOf(error) === 409) {
          return step === "confirm" ? { kind: "already-seated" } : { kind: "table-unavailable" };
        }
        return { kind: "failed", error };
      } finally {
        inFlight.current = false;
      }
    },
    [api, queryClient]
  );

  return { seat };
}
