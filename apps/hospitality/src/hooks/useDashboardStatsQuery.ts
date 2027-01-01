import { useQuery } from "@tanstack/react-query";
import { EVENT_HOLD_RELEASE_REASONS } from "@mbe/types";
import type { Reservation, WaitlistEntry, Deposit } from "@mbe/types";
import { dayTotals } from "../utils/reservation-service-groups.js";
import type { ListReservationsParams } from "@mbe/api-client";
import { deviceDate } from "../utils/service-day.js";
import { useVenue } from "../contexts/VenueContext.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";
import { readError } from "./create-query-hook.js";
import { useApiClient } from "./useApiClient.js";
import { fetchRows } from "./fetch-all-pages.js";
import { useStaffTonight } from "./useStaffTonight.js";

/* ── Types ───────────────────────────────────────────── */

export interface DashboardStats {
  totalReservations: number;
  expectedCovers: number;
  upcomingCount: number;
  cancellationRate: number;
  cancellationTrend: "up" | "down" | "neutral";
  /** The four below are `null` while not known: still loading, or the read failed (#14663). */
  waitlistCount: number | null;
  longestWaitMinutes: number | null;
  depositAtRiskCount: number | null;
  noShowExposureCents: number | null;
}

/** A read beside the reservations that failed, so its figures may be missing or old. */
export interface FailedRead {
  readonly read: "waitlist" | "deposits";
  readonly error: Error;
  readonly retry: () => void;
}

export interface UseDashboardStatsQueryResult {
  reservations: readonly Reservation[];
  stats: DashboardStats;
  isLoading: boolean;
  /** The reservations read's own failure. */
  error: Error | null;
  failedReads: readonly FailedRead[];
  refetch: () => void;
}

/** Stats derived from reservations only — see {@link computeStatsFromReservations}. */
type ReservationStats = Omit<
  DashboardStats,
  "waitlistCount" | "longestWaitMinutes" | "depositAtRiskCount" | "noShowExposureCents"
>;

/** Stats derived from waitlist entries only — see {@link computeWaitlistStats}. */
type WaitlistStats = Pick<DashboardStats, "waitlistCount" | "longestWaitMinutes">;

/** Stats derived from deposits only — see {@link computeDepositStats}. */
type DepositStats = Pick<DashboardStats, "depositAtRiskCount" | "noShowExposureCents">;

/* ── Helpers ─────────────────────────────────────────── */

const WAITLIST_QUERY_KEY = "waitlist" as const;
const DEPOSITS_QUERY_KEY = "deposits" as const;

const FALLBACK_RESERVATION_STATS: ReservationStats = {
  totalReservations: 0,
  expectedCovers: 0,
  upcomingCount: 0,
  cancellationRate: 0,
  cancellationTrend: "neutral",
};

const FALLBACK_WAITLIST_STATS: WaitlistStats = {
  waitlistCount: 0,
  longestWaitMinutes: 0,
};

const UNKNOWN_WAITLIST_STATS: WaitlistStats = { waitlistCount: null, longestWaitMinutes: null };
const UNKNOWN_DEPOSIT_STATS: DepositStats = { depositAtRiskCount: null, noShowExposureCents: null };

const FALLBACK_DEPOSIT_STATS: DepositStats = {
  depositAtRiskCount: 0,
  noShowExposureCents: 0,
};

const RELEASED_HOLDS: readonly (string | null | undefined)[] = EVENT_HOLD_RELEASE_REASONS;

function computeUpcoming(reservations: readonly Reservation[]): number {
  const now = new Date();
  const twoHoursLater = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  return reservations.filter((r) => {
    if (r.status === "CANCELLED" || r.status === "NO_SHOW") return false;
    // A party seated early keeps its CONFIRMED status; the table history says it has arrived.
    if (r.seatedTableIds?.length || r.leftTableIds?.length) return false;
    const start = new Date(r.startTime);
    return start >= now && start <= twoHoursLater;
  }).length;
}

export function computeStatsFromReservations(
  reservations: readonly Reservation[]
): ReservationStats {
  // Tables held for a Big Table event and let go were never booked, so nobody cancelled them.
  const booked = reservations.filter((r) => !RELEASED_HOLDS.includes(r.cancellationReason));
  if (booked.length === 0) return FALLBACK_RESERVATION_STATS;

  const { bookings, covers } = dayTotals(booked);
  const cancelled = booked.filter((r) => r.status === "CANCELLED");
  const rate = Math.round((cancelled.length / booked.length) * 100);

  return {
    totalReservations: bookings,
    expectedCovers: covers,
    upcomingCount: computeUpcoming(booked),
    cancellationRate: rate,
    cancellationTrend: rate > 10 ? "up" : rate < 5 ? "down" : "neutral",
  };
}

export function computeWaitlistStats(entries: readonly WaitlistEntry[]): WaitlistStats {
  if (entries.length === 0) return FALLBACK_WAITLIST_STATS;

  // A called party keeps the quote it joined with; only those still waiting have a wait.
  const waiting = entries.filter((e) => e.status === "waiting");
  const waits = waiting.flatMap((e) => e.estimatedWaitMinutes ?? []);
  const noEstimate = waiting.length > 0 ? null : 0;
  return {
    waitlistCount: entries.length,
    longestWaitMinutes: waits.length > 0 ? Math.max(...waits) : noEstimate,
  };
}

export function computeDepositStats(
  deposits: readonly Deposit[],
  reservations: readonly Reservation[]
): DepositStats {
  if (deposits.length === 0) return FALLBACK_DEPOSIT_STATS;

  // A deposit never paid stays `pending` after its booking is gone (same rule as the group dashboard).
  const stillOn = new Set(
    reservations.filter((r) => r.status === "PENDING" || r.status === "CONFIRMED").map((r) => r.id)
  );

  return {
    depositAtRiskCount: deposits.filter(
      (d) => d.status === "held" || (d.status === "pending" && stillOn.has(d.reservationId))
    ).length,
    noShowExposureCents: deposits
      .filter((d) => d.status === "forfeited")
      .reduce((sum, d) => sum + d.amountCents, 0),
  };
}

/* ── Hook ────────────────────────────────────────────── */

export function useDashboardStatsQuery(): UseDashboardStatsQueryResult {
  const { selectedVenueId } = useVenue();
  const api = useApiClient();
  // The service day, which after midnight is still the one that opened; the device's date stands in
  // until the venue's hours load.
  const { serviceDate } = useStaffTonight(selectedVenueId);
  const today = serviceDate ?? deviceDate(new Date());

  const reservationsQuery = useQuery({
    queryKey: [RESERVATIONS_QUERY_KEY, { date: today, venueId: selectedVenueId }],
    queryFn: () =>
      fetchRows<Reservation, ListReservationsParams>(
        { date: today, ...(selectedVenueId ? { venueId: selectedVenueId } : {}) },
        (params) => api.reservations.list(params)
      ),
    enabled: Boolean(selectedVenueId),
  });

  const waitlistQuery = useQuery({
    queryKey: [WAITLIST_QUERY_KEY, { venueId: selectedVenueId }],
    queryFn: () => api.waitlist.list(selectedVenueId ?? ""),
    enabled: Boolean(selectedVenueId),
  });

  const depositsQuery = useQuery({
    queryKey: [DEPOSITS_QUERY_KEY, { date: today, venueId: selectedVenueId }],
    queryFn: () => api.deposits.listByVenueAndDate(selectedVenueId ?? "", today),
    enabled: Boolean(selectedVenueId),
  });

  const reservations = reservationsQuery.data ?? [];

  const stats: DashboardStats = {
    ...computeStatsFromReservations(reservations),
    ...(waitlistQuery.data ? computeWaitlistStats(waitlistQuery.data) : UNKNOWN_WAITLIST_STATS),
    ...(depositsQuery.data
      ? computeDepositStats(depositsQuery.data, reservations)
      : UNKNOWN_DEPOSIT_STATS),
  };

  const failedReads = (
    [
      ["waitlist", waitlistQuery],
      ["deposits", depositsQuery],
    ] as const
  ).flatMap(([read, query]): FailedRead[] => {
    const error = readError(query);
    return error ? [{ read, error, retry: () => void query.refetch() }] : [];
  });

  return {
    reservations,
    stats,
    failedReads,
    isLoading: reservationsQuery.isLoading,
    error: readError(reservationsQuery),
    refetch: () => {
      void reservationsQuery.refetch();
    },
  };
}
