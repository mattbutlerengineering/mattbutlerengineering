import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ApiClientError,
  type ReservationUpdateResult,
  type TableStatusChange,
} from "@mbe/api-client";
import {
  EVENT_HOLD_RELEASE_REASONS,
  type Reservation,
  type Table,
  type TableStatus,
  type UpdateReservationRequest,
  type WalkInRequest,
} from "@mbe/types";
import { useReservations, RESERVATIONS_QUERY_KEY } from "./useReservations.js";
import { useTables, TABLES_QUERY_KEY } from "./useTables.js";
import { DEPOSITS_QUERY_KEY } from "./useDeposits.js";
import { useApiClient } from "./useApiClient.js";
import { compareTableNames } from "../utils/table-order.js";
import { withQuotedFeeNote, type CancellationQuote } from "./useCancellationQuote.js";
import { dayTotals } from "../utils/reservation-service-groups.js";

/** Tables held while the guest paid, then let go: the event was never booked on them. */
const RELEASED_HOLDS: readonly (string | null | undefined)[] = EVENT_HOLD_RELEASE_REASONS;

/* ── Params ─────────────────────────────────────────── */

export interface UseTimelineDataParams {
  venueId: string | undefined;
  date: string;
}

/* ── Cancel args ────────────────────────────────────── */

export interface CancelArgs {
  reason: string;
  note: string;
  /** The quote shown to staff. Threaded so the executed cancellation and the
   *  displayed fee derive from the same evaluation. `null` when no policy. */
  quote: CancellationQuote | null;
}

/* ── Stats ──────────────────────────────────────────── */

export interface TimelineStats {
  confirmed: number;
  pending: number;
  totalCovers: number;
  total: number;
}

/* ── Result ─────────────────────────────────────────── */

export interface UseTimelineDataResult {
  reservations: Reservation[];
  tables: Table[];
  isLoading: boolean;
  fetchError: Error | null;
  stats: TimelineStats;
  /** True when `reservations` was served from the offline cache after a
   * fetch failure — see `useReservations().isFromCache`. */
  isFromCache: boolean;
  /** Epoch ms `reservations` was last confirmed synced with the server —
   * see `useReservations().lastSyncedAt`. */
  lastSyncedAt: number | undefined;
  /** Refetches both queries; resolves once both have settled, rejects with the first failure. */
  refetch: () => Promise<void>;
  seatGuest: (reservation: Reservation) => Promise<Reservation>;
  cancelReservation: (id: string, args: CancelArgs) => Promise<void>;
  updateReservation: (
    id: string,
    data: UpdateReservationRequest
  ) => Promise<ReservationUpdateResult>;
  markNoShow: (
    id: string,
    despiteSeating?: boolean
  ) => Promise<{ reservation: Reservation; warning?: string }>;
  createWalkIn: (data: WalkInRequest) => Promise<Reservation>;
  updateTableStatus: (tableId: string, status: TableStatus) => Promise<TableStatusChange>;
}

/* ── Hook ───────────────────────────────────────────── */

export function useTimelineData({ venueId, date }: UseTimelineDataParams): UseTimelineDataResult {
  const api = useApiClient();
  const queryClient = useQueryClient();

  const enabled = !!venueId;

  const {
    data: allReservations,
    isLoading: reservationsLoading,
    error: reservationsError,
    isFromCache,
    lastSyncedAt,
    refetch: refetchReservations,
  } = useReservations({
    venueId,
    date,
    enabled,
  });

  const {
    data: rawTables,
    isLoading: tablesLoading,
    error: tablesError,
    refetch: refetchTables,
  } = useTables({
    venueId,
    enabled,
  });

  const isLoading = reservationsLoading || tablesLoading;
  const fetchError = reservationsError ?? tablesError;

  const tables = useMemo(() => {
    if (!rawTables) return [];
    return [...rawTables].sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority;
      return compareTableNames(a.tableNumber || a.name, b.tableNumber || b.name);
    });
  }, [rawTables]);

  const reservations = useMemo(
    () =>
      (allReservations ?? []).filter(
        (r) => r.date === date && !RELEASED_HOLDS.includes(r.cancellationReason)
      ),
    [allReservations, date]
  );

  const stats = useMemo<TimelineStats>(() => {
    const confirmed = reservations.filter((r) => r.status === "CONFIRMED").length;
    const pending = reservations.filter((r) => r.status === "PENDING").length;
    const { bookings, covers } = dayTotals(reservations);
    return { confirmed, pending, totalCovers: covers, total: bookings };
  }, [reservations]);

  // Both queries settle before this resolves, so a Retry handler speaks about the whole grid.
  // A refetch failure rejects (react-query's own `refetch` never does) — the caller can then
  // leave the surface to `fetchError` without reading it back out of a stale closure.
  const refetch = async (): Promise<void> => {
    const [reservationsResult, tablesResult] = await Promise.all([
      refetchReservations(),
      refetchTables(),
    ]);
    const error = reservationsResult.error ?? tablesResult.error;
    if (error) throw error;
  };

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: [RESERVATIONS_QUERY_KEY] });
    void queryClient.invalidateQueries({ queryKey: [TABLES_QUERY_KEY] });
  };

  /** Runs a write and refreshes after it; also when it is refused as out of date (409). */
  const write = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      const result = await work();
      invalidateAll();
      return result;
    } catch (error) {
      if (error instanceof ApiClientError && error.problemDetails.status === 409) invalidateAll();
      throw error;
    }
  };

  const seatGuest = (reservation: Reservation): Promise<Reservation> =>
    write(async () => {
      // The server state machine has no CONFIRMED -> CONFIRMED edge, so only PENDING needs the update.
      const updated =
        reservation.status === "CONFIRMED"
          ? reservation
          : await api.reservations.update(reservation.id, { status: "CONFIRMED" });
      await api.tables.updateStatus(reservation.tableId, "OCCUPIED", reservation.id);
      return updated;
    });

  const cancelReservation = (id: string, { reason, note, quote }: CancelArgs): Promise<void> =>
    write(async () => {
      await api.reservations.cancelWithReason(id, {
        cancellationReason: reason,
        cancellationNote: withQuotedFeeNote(note, quote),
      });
      // Cancelling one table of an event moves its deposit to another.
      void queryClient.invalidateQueries({ queryKey: [DEPOSITS_QUERY_KEY] });
    });

  const updateReservation = (
    id: string,
    data: UpdateReservationRequest
  ): Promise<ReservationUpdateResult> => write(() => api.reservations.updateWithWarning(id, data));

  const markNoShow = (
    id: string,
    despiteSeating?: boolean
  ): Promise<{ reservation: Reservation; warning?: string }> =>
    write(() => api.reservations.markNoShow(id, despiteSeating));

  const createWalkIn = (data: WalkInRequest): Promise<Reservation> =>
    write(() => api.reservations.walkIn(data));

  const updateTableStatus = (tableId: string, status: TableStatus): Promise<TableStatusChange> =>
    write(() => api.tables.changeStatus(tableId, status));

  return {
    reservations,
    tables,
    isLoading,
    fetchError,
    stats,
    isFromCache,
    lastSyncedAt,
    refetch,
    seatGuest,
    cancelReservation,
    updateReservation,
    markNoShow,
    createWalkIn,
    updateTableStatus,
  };
}
