import { useMemo } from "react";
import { EVENT_HOLD_RELEASE_REASONS, phoneSearchForms } from "@mbe/types";
import type { Reservation, ReservationStatus } from "@mbe/types";
import { searchText } from "../utils/search-text.js";
import { dayTotals } from "../utils/reservation-service-groups.js";
import { useReservations } from "./useReservations.js";

/** Text that can only be a phone number, or part of one. A pasted number may use any dash. */
const PHONE_TEXT = /^[\d\s()+./\p{Pd}]+$/u;

/** Tables held while the guest paid, then let go: the event was never booked on them. */
const RELEASED_HOLDS: readonly (string | null | undefined)[] = EVENT_HOLD_RELEASE_REASONS;

/* ── Types ───────────────────────────────────────────── */

export type StatusFilter = "all" | ReservationStatus;

export interface UseReservationDisplayParams {
  date: string;
  venueId: string | undefined;
  statusFilter: StatusFilter;
  searchQuery: string;
}

export interface ReservationDisplayStats {
  /** Without cancelled and no-show parties. */
  total: number;
  confirmed: number;
  pending: number;
  cancelled: number;
}

export interface UseReservationDisplayResult {
  /** Raw data from the API (undefined while loading) */
  data: Reservation[] | undefined;
  /** Aggregate stats computed from the full dataset (not affected by filters) */
  stats: ReservationDisplayStats;
  /** Reservations after applying statusFilter and searchQuery */
  filteredData: Reservation[];
  isLoading: boolean;
  error: Error | null;
  /** Re-runs the list query; resolves with `error: null` on success so Retry can speak. */
  refetch: () => Promise<{ error: Error | null }>;
  /** True when `data` was served from the offline cache after a fetch failure. */
  isFromCache: boolean;
  /** Epoch ms the data was last confirmed synced; undefined until a fetch or cache read lands. */
  lastSyncedAt: number | undefined;
}

/* ── Hook ────────────────────────────────────────────── */

/**
 * Orchestration hook that combines data fetching, stats computation, and
 * filtering for the ReservationsPage. Extracts the inline logic that was
 * previously embedded in the page component.
 */
export function useReservationDisplay({
  date,
  venueId,
  statusFilter,
  searchQuery,
}: UseReservationDisplayParams): UseReservationDisplayResult {
  const { data, isLoading, error, refetch, isFromCache, lastSyncedAt } = useReservations({
    date,
    venueId,
    enabled: Boolean(venueId),
  });

  const allReservations = useMemo(() => data ?? [], [data]);

  const stats = useMemo<ReservationDisplayStats>(() => {
    const confirmed = allReservations.filter((r) => r.status === "CONFIRMED").length;
    const pending = allReservations.filter((r) => r.status === "PENDING").length;
    // Tables held for a Big Table event and let go were never booked, so nobody cancelled them.
    const booked = allReservations.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
    const cancelled = booked.filter((r) => r.status === "CANCELLED").length;
    return { total: dayTotals(allReservations).bookings, confirmed, pending, cancelled };
  }, [allReservations]);

  const filteredData = useMemo<Reservation[]>(() => {
    let result = allReservations;

    if (statusFilter !== "all") {
      result = result.filter((r) => r.status === statusFilter);
    }

    const trimmed = searchQuery.trim();
    if (trimmed) {
      const q = searchText(trimmed);
      const phoneForms = PHONE_TEXT.test(trimmed) ? phoneSearchForms(trimmed) : [];
      result = result.filter((r) => {
        const phoneDigits = r.guestPhone?.replace(/\D/g, "") ?? "";
        return (
          searchText(r.guestName ?? "").includes(q) ||
          searchText(r.guestEmail ?? "").includes(q) ||
          phoneForms.some((form) => phoneDigits.includes(form))
        );
      });
    }

    return result;
  }, [allReservations, statusFilter, searchQuery]);

  return { data, stats, filteredData, isLoading, error, refetch, isFromCache, lastSyncedAt };
}
