import type { Reservation, ReservationStatus } from "@mbe/types";
import { formatInstant } from "./format.js";

/** Parties that will not sit tonight: they leave the service sheet's hours and its covers. */
const INACTIVE: ReadonlySet<ReservationStatus> = new Set(["CANCELLED", "NO_SHOW"]);

export function isInactive(reservation: Reservation): boolean {
  return INACTIVE.has(reservation.status);
}

export interface ServiceHour {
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

/** Guests still expected or already dined. */
export function activeCovers(reservations: readonly Reservation[]): number {
  return reservations.reduce((sum, r) => (isInactive(r) ? sum : sum + r.partySize), 0);
}

/**
 * The reservations list as a host reads a book: arrivals in time order, bucketed by the venue's
 * clock hour with each hour's parties and covers, and the parties that will not sit set apart.
 */
export function groupForService(
  reservations: readonly Reservation[],
  timeZone: string
): ServiceGroups {
  // A key, never shown: the venue's calendar day and clock hour of the arrival.
  const hourOf = (iso: string) =>
    formatInstant(
      iso,
      { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" },
      "en-US",
      timeZone || "UTC"
    );
  const sorted = [...reservations].sort(byArrival);
  const hours: ServiceHour[] = [];
  let currentKey: string | null = null;
  for (const reservation of sorted) {
    if (isInactive(reservation)) continue;
    const key = hourOf(reservation.startTime);
    const last = hours.at(-1);
    if (last && key === currentKey) {
      hours[hours.length - 1] = {
        ...last,
        reservations: [...last.reservations, reservation],
        covers: last.covers + reservation.partySize,
      };
    } else {
      hours.push({
        startTime: reservation.startTime,
        reservations: [reservation],
        covers: reservation.partySize,
      });
      currentKey = key;
    }
  }
  return { hours, inactive: sorted.filter(isInactive) };
}
