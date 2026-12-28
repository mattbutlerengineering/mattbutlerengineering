import { localDateTimeOf } from "@mbe/availability";
import type {
  VenueSettings,
  OperatingHours,
  DaySchedule,
  DurationRule,
  ReservationStatus,
} from "@mbe/types";

const DEFAULT_DURATION_RULES: DurationRule[] = [
  { minPartySize: 1, maxPartySize: 2, durationMinutes: 75 },
  { minPartySize: 3, maxPartySize: 4, durationMinutes: 90 },
  { minPartySize: 5, maxPartySize: 6, durationMinutes: 105 },
  { minPartySize: 7, maxPartySize: 10, durationMinutes: 120 },
];

export const DEFAULT_SLOT_INTERVAL = 15; // minutes

const DAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

function scheduleForDay(operatingHours: OperatingHours, dayIndex: number): DaySchedule | null {
  const dayName = DAY_NAMES[dayIndex];
  if (!dayName) return null;
  const schedule = operatingHours[dayName];
  if (!schedule || schedule.closed) return null;
  return schedule;
}

// --- Interfaces ---

export interface TableCandidate {
  id: string;
  capacity: number;
  priority: number;
}

export interface ReservationSlim {
  id: string;
  tableId: string;
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  partySize: number;
}

export interface HoldSlim {
  id: string;
  tableId: string;
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  partySize: number;
  expiresAt: Date;
}

// --- Pure rule functions ---

export function estimateDuration(partySize: number, venueSettings?: VenueSettings | null): number {
  // An empty array is treated as unset: reduce() below needs at least one rule.
  const configured = venueSettings?.durationRules;
  const rules = configured && configured.length > 0 ? configured : DEFAULT_DURATION_RULES;
  const rule = rules.find((r) => partySize >= r.minPartySize && partySize <= r.maxPartySize);

  if (rule) return rule.durationMinutes;

  if (venueSettings?.defaultReservationDuration) {
    return venueSettings.defaultReservationDuration;
  }

  const largestRule = rules.reduce((max, r) => (r.maxPartySize > max.maxPartySize ? r : max));
  const extraGuests = partySize - largestRule.maxPartySize;
  const extraTime = Math.ceil(extraGuests / 2) * 15;
  return largestRule.durationMinutes + extraTime;
}

export function parseOperatingHours(
  operatingHours: OperatingHours | null,
  date: string
): DaySchedule | null {
  if (!operatingHours) return null;
  // YYYY-MM-DD strings parse as UTC midnight; getUTCDay keeps weekday resolution
  // timezone-stable (same as internal getDaySchedule via getUTCDay).
  return scheduleForDay(operatingHours, new Date(date).getUTCDay());
}

// --- Booking window: single owner ---

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * The span of time a guest may book into: `now + minAdvanceBooking` hours up
 * to the end of the venue-local day `maxAdvanceBooking` days from today.
 * Built once by {@link bookingWindow} and passed as a plain fact into Gate 2
 * of the availability pipeline (`@mbe/availability` `runPipeline`).
 */
export interface BookingWindow {
  /** Earliest bookable instant (inclusive). */
  earliest: Date;
  /** Last bookable venue-local date (YYYY-MM-DD, inclusive); null = unbounded. */
  latestLocalDate: string | null;
  ianaTimezone: string;
}

/** Adds whole calendar days to a YYYY-MM-DD string (UTC arithmetic: no DST drift). */
function addCalendarDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function bookingWindow(
  settings:
    | Pick<VenueSettings, "minAdvanceBooking" | "maxAdvanceBooking" | "memberLeadDays">
    | null
    | undefined,
  now: Date,
  ianaTimezone: string,
  options: { member?: boolean } = {}
): BookingWindow {
  const minHours = settings?.minAdvanceBooking ?? 0;
  const baseDays = settings?.maxAdvanceBooking;
  // A verified Regulars Club member books `memberLeadDays` past the public limit (#9625).
  const maxDays =
    baseDays !== undefined && options.member
      ? baseDays + (settings?.memberLeadDays ?? 0)
      : baseDays;
  return {
    earliest: new Date(now.getTime() + minHours * MS_PER_HOUR),
    latestLocalDate:
      maxDays === undefined
        ? null
        : addCalendarDays(venueLocalDateString(now, ianaTimezone), maxDays),
    ianaTimezone,
  };
}

// --- Guest self-service modification policy ---

export type GuestModificationViolation = "MODIFICATION_CUTOFF" | "PARTY_SIZE_CHANGE_TOO_LARGE";

/**
 * Venue limits on a guest changing their own booking: no time or party-size
 * change within `guestModificationCutoffHours` of the current start, and a
 * cap on `|newPartySize - currentPartySize|`. Unset settings impose nothing.
 * Returns the violated rule, or `null` when the change may proceed.
 */
export function checkGuestModificationPolicy(
  settings:
    | Pick<VenueSettings, "guestModificationCutoffHours" | "guestMaxPartySizeChange">
    | null
    | undefined,
  reservation: { startTime: Date; partySize: number },
  changes: { partySize?: number; movesTime?: boolean },
  now: Date
): GuestModificationViolation | null {
  const partyDelta =
    changes.partySize === undefined ? 0 : Math.abs(changes.partySize - reservation.partySize);

  const cutoffHours = settings?.guestModificationCutoffHours;
  if (cutoffHours !== undefined && (changes.movesTime || partyDelta > 0)) {
    const hoursAway = (reservation.startTime.getTime() - now.getTime()) / MS_PER_HOUR;
    if (hoursAway < cutoffHours) return "MODIFICATION_CUTOFF";
  }

  const maxChange = settings?.guestMaxPartySizeChange;
  if (maxChange !== undefined && partyDelta > maxChange) return "PARTY_SIZE_CHANGE_TOO_LARGE";

  return null;
}

// --- Double-booking predicate: single declaration ---
//
// The overlap window, the "booked" status set, and the hold-expiry rule are
// declared once here as Prisma-shaped threshold/filter data. checkTableConflict
// (below) evaluates them in memory; bookSlot's SQL re-check spreads the SAME
// values directly into its Prisma `where` clause. One declaration, two
// consumers — the two forms cannot silently diverge.
//
// That declaration is the plain overlap only. A service's buffer between seatings
// (`bufferMinutes`) needs the service hours, so it is NOT in the SQL re-check: the
// availability gate (`judgeBooking`, run by bookSlot under the same table lock) decides
// it through the engine's `checkTableConflict`. Walk-ins skip the gate, so they are
// judged on plain overlap here and never by the buffer (Owner decision, #10482).

/**
 * Reservation statuses of a visit that is not happening, so it takes no table and no covers.
 * See {@link TABLE_FREE_STATUSES} for a party that has left.
 */
export const NOT_BOOKED_STATUSES: readonly ReservationStatus[] = ["CANCELLED", "NO_SHOW"];

/**
 * Statuses that leave the table free for the rest of the slot (#14288), for the overlap re-checks
 * in SQL: the not-booked ones, and a party that has left. The engine is given parties that left,
 * ended by {@link tableTakenUntil}, because their covers and the cleaning gap still count.
 */
export const TABLE_FREE_STATUSES: readonly ReservationStatus[] = [
  ...NOT_BOOKED_STATUSES,
  "COMPLETED",
];

/**
 * When a booking stops taking its table: its end, or for a party that has left the last change to
 * the booking, which is when it was completed or later. Completed before its start, it ends before
 * it begins and so overlaps nothing.
 */
export function tableTakenUntil(booking: {
  status: ReservationStatus;
  endTime: Date;
  updatedAt: Date;
}): Date {
  const { status, endTime, updatedAt } = booking;
  return status === "COMPLETED" && updatedAt < endTime ? updatedAt : endTime;
}

/**
 * Converts a UTC instant (typically `now`) to the venue-local calendar date
 * string (YYYY-MM-DD) for a given IANA timezone. This is the "what day is it
 * right now, at this venue" query — distinct from `toDateString` (from
 * `@mbe/types`), which reads a Date's own UTC calendar day. That's correct
 * for date-only DB columns (stored as local-midnight-UTC, so they round-trip
 * through `toDateString` to the same local date string) but wrong when
 * applied directly to `now` for a venue west of UTC near local midnight —
 * `now`'s UTC calendar day can already be tomorrow relative to the venue.
 */
export function venueLocalDateString(instant: Date, ianaTimezone: string): string {
  return localDateTimeOf(instant, ianaTimezone).date;
}

const MS_PER_DAY = 86_400_000;

/**
 * The service days whose rows can overlap service day `date`'s instants,
 * declared once (ADR-029): D-1 through D+1. A booking's `date` is the service
 * day it opened on, so one starting 01:00 belongs to D-1 yet conflicts with
 * D's early seatings, and vice versa. `date` is a date-only (UTC-midnight)
 * value; the overlap itself stays exact to the instant via
 * {@link overlapWindow} / the pacing window, so widening never adds a false
 * conflict. Spread into a Prisma `where.date`.
 */
export function serviceDayConflictWindow(date: Date): { gte: Date; lte: Date } {
  return {
    gte: new Date(date.getTime() - MS_PER_DAY),
    lte: new Date(date.getTime() + MS_PER_DAY),
  };
}

export {
  overlapWindow,
  activeHoldWindow,
  checkTableConflict,
  checkPacingForSlot,
  filterSuitableTables,
  selectBestTable,
  type TableFilter,
} from "@mbe/availability";
