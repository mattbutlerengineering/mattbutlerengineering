import type { Reservation } from "@mbe/types";

const LISTED = 5;

/** Bookings to read for the list, so events over several tables still leave five visits to show. */
export const RECENT_VISITS_LIMIT = 30;

/**
 * A guest's latest visits. A Big Table event is one reservation per table, all starting together,
 * so its tables become one line with the whole party (#15423). A table that was not used says
 * nothing about a party that came, so it is left out unless no table was used.
 */
export function recentVisits(reservations: readonly Reservation[]): Reservation[] {
  const visits = new Map<string, Reservation[]>();
  for (const r of reservations) {
    const key = r.source === "event_proposal" ? `event:${r.startTime}` : r.id;
    visits.set(key, [...(visits.get(key) ?? []), r]);
  }
  return [...visits.values()].slice(0, LISTED).flatMap((tables) => {
    const open = tables.filter((r) => r.status !== "CANCELLED" && r.status !== "NO_SHOW");
    const noShow = tables.filter((r) => r.status === "NO_SHOW");
    const told = [open, noShow, tables].find((some) => some.length > 0) ?? [];
    return told
      .slice(0, 1)
      .map((r) => ({ ...r, partySize: told.reduce((sum, one) => sum + one.partySize, 0) }));
  });
}
