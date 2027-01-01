import {
  BOOKING_CHANNELS,
  type BookingChannel,
  type BookingSourceCounts,
  type BookingStepCounts,
  type JobQueueHealthMetrics,
} from "@mbe/types";
import { addDays } from "@mbe/availability";
import { bookingStepsService } from "./booking-steps.js";
import { loadTimezone, venueDayStart } from "./current-service-day.js";
import { prisma } from "./database.js";
import { RESERVATION_EVENT_KINDS, type ReservationEventKind } from "./reservation-events.js";

/**
 * Counts-only booking-funnel telemetry (issue #3665, part 1/5 of the
 * booking-funnel telemetry feature). Deliberately returns aggregate counts
 * ONLY — never a reservation id, guest name, email, or phone. No PII may be
 * added to this shape; downstream sensor collectors (parts 2-5) depend on
 * that guarantee.
 */

export interface ReservationStatusCounts {
  pending: number;
  confirmed: number;
  cancelled: number;
  completed: number;
  noShow: number;
}

export interface DepositTransitionCounts {
  held: number;
  applied: number;
  refunded: number;
  forfeited: number;
}

/** Event counts for the day; counts only, never a reservation or actor id. */
export interface ReservationEventCounts {
  byKind: Record<ReservationEventKind, number>;
  rejectedTransitions: number;
}

export interface DailyBookingMetrics {
  date: string;
  venueId: string;
  reservations: ReservationStatusCounts;
  deposits: DepositTransitionCounts;
  events: ReservationEventCounts;
  /** The day's bookings by channel; cancelled ones are left out. */
  bySource: BookingSourceCounts;
  /** Steps of the public booking page reached that day (ADR-103). */
  steps: BookingStepCounts;
}

export interface GetDailyBookingMetricsParams {
  /** YYYY-MM-DD */
  date: string;
  venueId: string;
}

const RESERVATION_STATUS_KEYS = {
  PENDING: "pending",
  CONFIRMED: "confirmed",
  CANCELLED: "cancelled",
  COMPLETED: "completed",
  NO_SHOW: "noShow",
} as const;

/** A null (legacy) or unknown source counts as "unspecified". */
function toChannel(source: string | null): BookingChannel {
  return BOOKING_CHANNELS.find((channel) => channel === source) ?? "unspecified";
}

function countBySource(
  groups: ReadonlyArray<{ source: string | null; _count: number }>
): BookingSourceCounts {
  return Object.fromEntries(
    BOOKING_CHANNELS.map((channel) => [
      channel,
      groups
        .filter((group) => toChannel(group.source) === channel)
        .reduce((sum, group) => sum + group._count, 0),
    ])
  ) as BookingSourceCounts;
}

async function getDailyBookingMetrics(
  params: GetDailyBookingMetricsParams
): Promise<DailyBookingMetrics> {
  const { date, venueId } = params;
  // `Reservation.date` is a @db.Date column (no time component), so exact
  // equality on UTC midnight scopes to the whole day. Deposit and event columns
  // are instants, so those need the venue's own [midnight, next midnight).
  const serviceDate = new Date(`${date}T00:00:00.000Z`);
  const timezone = await loadTimezone(venueId);
  const range = {
    gte: venueDayStart(date, timezone),
    lt: venueDayStart(addDays(date, 1), timezone),
  };

  const [reservationGroups, sourceGroups, held, applied, refunded, forfeited, eventGroups, steps] =
    await Promise.all([
      prisma.reservation.groupBy({
        by: ["status"],
        where: { venueId, date: serviceDate },
        _count: true,
      }),
      prisma.reservation.groupBy({
        by: ["source"],
        where: { venueId, date: serviceDate, status: { not: "CANCELLED" } },
        _count: true,
      }),
      prisma.deposit.count({
        where: { reservation: { venueId }, heldAt: range },
      }),
      prisma.deposit.count({
        where: { reservation: { venueId }, appliedAt: range },
      }),
      prisma.deposit.count({
        where: { reservation: { venueId }, refundedAt: range },
      }),
      prisma.deposit.count({
        where: { reservation: { venueId }, forfeitedAt: range },
      }),
      prisma.reservationEvent.groupBy({
        by: ["kind"],
        where: { venueId, createdAt: range },
        _count: true,
      }),
      bookingStepsService.stepsOn(venueId, date),
    ]);

  const reservations: ReservationStatusCounts = {
    pending: 0,
    confirmed: 0,
    cancelled: 0,
    completed: 0,
    noShow: 0,
  };
  for (const group of reservationGroups) {
    const key = RESERVATION_STATUS_KEYS[group.status];
    reservations[key] = group._count;
  }

  const byKind = Object.fromEntries(RESERVATION_EVENT_KINDS.map((kind) => [kind, 0])) as Record<
    ReservationEventKind,
    number
  >;
  for (const group of eventGroups) {
    if (group.kind in byKind) byKind[group.kind as ReservationEventKind] = group._count;
  }

  return {
    date,
    venueId,
    reservations,
    deposits: { held, applied, refunded, forfeited },
    events: { byKind, rejectedTransitions: byKind.transition_rejected },
    bySource: countBySource(sourceGroups),
    steps,
  };
}

const SCHEDULED_JOB_STATUS_KEYS = {
  PENDING: "pending",
  PROCESSING: "processing",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const;

async function getJobQueueHealth(params: { venueId: string }): Promise<JobQueueHealthMetrics> {
  const { venueId } = params;
  const groups = await prisma.scheduledJob.groupBy({
    by: ["status"],
    where: { venueId },
    _count: true,
  });

  const counts: JobQueueHealthMetrics = {
    venueId,
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const group of groups) {
    const key = SCHEDULED_JOB_STATUS_KEYS[group.status];
    counts[key] = group._count;
  }

  return counts;
}

export const bookingMetricsService = {
  getDailyBookingMetrics,
  getJobQueueHealth,
};
