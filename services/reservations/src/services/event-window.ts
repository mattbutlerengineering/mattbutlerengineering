import { serviceDayInstant } from "@mbe/availability";
import { eventEndMinute } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** An unpaid acceptance holds its tables this long before another guest may take them. */
export const EVENT_HOLD_MINUTES = 15;

/** Default evening service window (venue-local) for legacy rows without explicit event times. */
const DEFAULT_EVENT_START_MINUTES = 17 * 60;
const DEFAULT_EVENT_END_MINUTES = 23 * 60;
const DEFAULT_SINGLE_TIME_DURATION_MINUTES = 180;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface EventWindowOptions {
  startTime?: string | null;
  endTime?: string | null;
  ianaTimezone?: string | null;
}

function parseHHMM(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = HHMM_RE.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function resolveServiceInstant(serviceDate: string, minute: number, tz: string): Date {
  return (
    serviceDayInstant(serviceDate, minute, tz) ??
    serviceDayInstant(serviceDate, minute + 60, tz) ??
    new Date(new Date(`${serviceDate}T00:00:00.000Z`).getTime() + minute * MINUTE_MS)
  );
}

/**
 * Resolves a `(startTime, endTime)` pair atomically: if the proposal specifies its own `startTime`,
 * both fields come from the proposal (never mixing `proposal.startTime` with `request.endTime`).
 */
export function resolveEventTimePair(
  proposal: { startTime: string | null; endTime: string | null },
  request: { startTime: string | null; endTime: string | null }
): { startTime: string | null; endTime: string | null } {
  return proposal.startTime != null
    ? { startTime: proposal.startTime, endTime: proposal.endTime }
    : { startTime: request.startTime, endTime: request.endTime };
}

/**
 * The Big Table (#11814, #12878): builds the real venue-timezone time window that an accepted
 * private event holds its tables for, so lunch and next-day turns remain bookable.
 *
 * - When `startTime` and `endTime` (`HH:MM`) are provided, converts them in `ianaTimezone`
 *   (defaulting to `"UTC"` if omitted). An end at midnight or in the early hours is the next day's.
 * - When only `startTime` is provided, reserves a 3-hour window starting at `startTime`.
 * - When neither time is set (legacy rows) and `ianaTimezone` is known, falls back to the
 *   evening service window (`17:00`–`23:00` local) instead of blocking 36 hours.
 * - When called with neither times nor timezone (1-arg legacy fallback), keeps the 36-hour
 *   conservative span from UTC midnight so cross-timezone callers never under-block.
 */
export function eventWindow(
  date: Date,
  options?: EventWindowOptions
): { startTime: Date; endTime: Date } {
  const serviceDate = date.toISOString().slice(0, 10);
  const startMin = parseHHMM(options?.startTime);

  if (startMin !== null) {
    const tz = options?.ianaTimezone ?? "UTC";
    const endMin =
      options?.startTime && options.endTime && parseHHMM(options.endTime) !== null
        ? eventEndMinute(options.startTime, options.endTime)
        : null;
    const resolvedEndMin = endMin ?? startMin + DEFAULT_SINGLE_TIME_DURATION_MINUTES;
    const startInstant = resolveServiceInstant(serviceDate, startMin, tz);
    let endInstant = resolveServiceInstant(serviceDate, resolvedEndMin, tz);
    // DST spring-forward can shift a nonexistent start time past an existing end time; clamp duration.
    if (endInstant.getTime() <= startInstant.getTime()) {
      endInstant = new Date(startInstant.getTime() + (resolvedEndMin - startMin) * MINUTE_MS);
    }
    return { startTime: startInstant, endTime: endInstant };
  }

  if (options?.ianaTimezone) {
    return {
      startTime: resolveServiceInstant(
        serviceDate,
        DEFAULT_EVENT_START_MINUTES,
        options.ianaTimezone
      ),
      endTime: resolveServiceInstant(serviceDate, DEFAULT_EVENT_END_MINUTES, options.ianaTimezone),
    };
  }

  return { startTime: date, endTime: new Date(date.getTime() + 36 * HOUR_MS) };
}

/**
 * Whether a sent proposal can no longer be answered: its link ran out, or the event it is for has
 * begun. A link lives 14 days whatever the event date, so expiry alone would let a guest pay a
 * deposit for an evening already gone (#14221). With no start time given, the assumed evening
 * window's end decides, so a same-day answer is never refused on a guessed start.
 */
export function proposalLapsed(
  proposal: {
    expiresAt: Date | null;
    startTime: string | null;
    endTime: string | null;
    request: { requestedDate: Date; startTime: string | null; endTime: string | null };
    venue: { ianaTimezone: string };
  },
  now: Date
): boolean {
  if (proposal.expiresAt !== null && proposal.expiresAt <= now) return true;
  const times = resolveEventTimePair(proposal, proposal.request);
  const window = eventWindow(proposal.request.requestedDate, {
    ...times,
    ianaTimezone: proposal.venue.ianaTimezone,
  });
  return (times.startTime ? window.startTime : window.endTime) <= now;
}

/**
 * Whether a guest can no longer answer a sent proposal. An acceptance begun in time may still
 * finish while its tables are held, so a guest paying as the event starts is never told the link
 * expired.
 */
export async function answerClosed(
  tx: Prisma.TransactionClient,
  venueId: string,
  proposal: Parameters<typeof proposalLapsed>[0] & { eventId: string | null },
  now: Date
): Promise<boolean> {
  if (!proposalLapsed(proposal, now)) return false;
  if (!proposal.eventId) return true;
  const held = await tx.reservation.findFirst({
    where: {
      venueId,
      eventId: proposal.eventId,
      status: "PENDING",
      createdAt: { gt: new Date(now.getTime() - EVENT_HOLD_MINUTES * MINUTE_MS) },
    },
    select: { id: true },
  });
  return held === null;
}
