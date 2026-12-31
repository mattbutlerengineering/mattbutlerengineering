import type { Reservation, ReservationStatus } from "@mbe/types";
import { formatInstant } from "./format.js";

/** Parties that will not sit tonight: they leave the service sheet's hours and its covers. */
const INACTIVE: ReadonlySet<ReservationStatus> = new Set(["CANCELLED", "NO_SHOW"]);

function isInactive(reservation: Reservation): boolean {
  return INACTIVE.has(reservation.status);
}

export interface ServiceHour {
  /** The venue's calendar day and clock hour: stays the same as parties come and go. */
  key: string;
  /** Start time of the hour's first arrival; format it with the hour alone for the label. */
  startTime: string;
  reservations: Reservation[];
  covers: number;
}

export interface ServiceGroups {
  hours: ServiceHour[];
  /** Cancelled and no-show parties, in arrival order. */
  inactive: Reservation[];
}

const byArrival = (a: Reservation, b: Reservation) =>
  Date.parse(a.startTime) - Date.parse(b.startTime) || a.id.localeCompare(b.id);

/**
 * A day's bookings and guests, counting only parties still expected or already dined. Every page
 * that shows a day's totals uses this, so they agree (#15329).
 */
export function dayTotals(reservations: readonly Reservation[]): {
  bookings: number;
  covers: number;
} {
  const active = reservations.filter((r) => !isInactive(r));
  return { bookings: active.length, covers: active.reduce((sum, r) => sum + r.partySize, 0) };
}

/**
 * The reservations list as a host reads a book: arrivals in time order, bucketed by the venue's
 * clock hour with each hour's parties and covers, and the parties that will not sit set apart.
 */
export function groupForService(
  reservations: readonly Reservation[],
  timeZone: string
): ServiceGroups {
  // Never shown.
  const hourOf = (iso: string) =>
    formatInstant(
      iso,
      { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" },
      "en-US",
      timeZone || "UTC"
    );
  const sorted = [...reservations].sort(byArrival);
  const hours: ServiceHour[] = [];
  for (const reservation of sorted) {
    if (isInactive(reservation)) continue;
    const key = hourOf(reservation.startTime);
    const last = hours.at(-1);
    if (last?.key === key) {
      hours[hours.length - 1] = {
        ...last,
        reservations: [...last.reservations, reservation],
        covers: last.covers + reservation.partySize,
      };
    } else {
      hours.push({
        key,
        startTime: reservation.startTime,
        reservations: [reservation],
        covers: reservation.partySize,
      });
    }
  }
  return { hours, inactive: sorted.filter(isInactive) };
}
