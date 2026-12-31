import type { Reservation } from "@mbe/types";

const LISTED = 5;

/** Bookings to read for the list, so events over several tables still leave five visits to show. */
export const RECENT_VISITS_LIMIT = 100;

/** Tables of an event held while the guest paid, then let go: the event was never booked on them. */
const RELEASED_HOLDS: readonly (string | null | undefined)[] = [
  "event_hold_expired",
  "event_deposit_failed",
  "event_declined",
];

/**
 * A guest's latest visits. A Big Table event is one reservation per table, all starting together,
 * so its tables become one line with the whole party (#15423). The line reads as attended if any
 * table was, else as a no-show if any table was one.
 */
export function recentVisits(reservations: readonly Reservation[]): Reservation[] {
  const visits = new Map<string, Reservation[]>();
  for (const r of reservations) {
    if (RELEASED_HOLDS.includes(r.cancellationReason)) continue;
    const key = r.source === "event_proposal" ? `event:${r.startTime}` : r.id;
    visits.set(key, [...(visits.get(key) ?? []), r]);
  }
  return [...visits.values()].slice(0, LISTED).flatMap((tables) => {
    const told =
      tables.find((r) => r.status !== "CANCELLED" && r.status !== "NO_SHOW") ??
      tables.find((r) => r.status === "NO_SHOW") ??
      tables[0];
    const partySize = tables.reduce((sum, r) => sum + r.partySize, 0);
    return told ? [{ ...told, partySize }] : [];
  });
}
