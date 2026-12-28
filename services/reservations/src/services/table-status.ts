import { deriveTableDisplayStatus, type Reservation, type TableStatusDelta } from "@mbe/types";
import { prisma } from "./database.js";
import { toReservation } from "./serializers.js";
import { currentServiceDay } from "./current-service-day.js";
import { NOT_BOOKED_STATUSES } from "./slot-rules.js";

/**
 * Picks the reservation that represents "now" for a table's derived display
 * status — mirrors the event-sourced client's projection. `table-status:changed`
 * (see routes/events.ts) always carries whichever reservation just
 * transitioned; replaying those deltas in order leaves a table showing
 * either the reservation currently underway, or (once it ends, before the
 * next begins) the soonest upcoming one. This picks the same reservation
 * directly from a point-in-time read, so a resync snapshot agrees with
 * whatever the live delta stream would have produced. With nothing underway
 * or upcoming, the last one to start stands (the table still needs bussing).
 */
export function selectCurrentReservation(
  reservations: readonly Reservation[],
  now: Date
): Reservation | null {
  const nowMs = now.getTime();
  let underway: Reservation | null = null;
  let ended: Reservation | null = null;
  let next: Reservation | null = null;

  const startsAfter = (a: Reservation, b: Reservation | null) =>
    !b || new Date(a.startTime).getTime() > new Date(b.startTime).getTime();

  for (const reservation of reservations) {
    if (new Date(reservation.startTime).getTime() > nowMs) {
      if (!next || startsAfter(next, reservation)) next = reservation;
    } else if (new Date(reservation.endTime).getTime() > nowMs) {
      if (startsAfter(reservation, underway)) underway = reservation;
    } else if (startsAfter(reservation, ended)) {
      ended = reservation;
    }
  }

  return underway ?? next ?? ended;
}

/**
 * Current derived status for every table in a venue — the snapshot a
 * reconnecting SSE client refetches to replace `table-status:changed`
 * deltas lost while disconnected (#3931). Reuses `deriveTableDisplayStatus`
 * (the same function `routes/events.ts` derives live deltas from) so this
 * never becomes a second, divergent definition of "what status is this
 * table" — including its `hasActiveHold: false` simplification, since
 * hold state isn't carried on the `Reservation` payload either path reads.
 *
 * Scoped to today's non-cancelled reservations, matching `briefingService`'s
 * single-day convention: a reservation days away cannot be "currently or
 * next occupying" a table right now.
 */
async function getSnapshot(venueId: string, now: Date = new Date()): Promise<TableStatusDelta[]> {
  // "Today" is the venue's service day: not the UTC date (#5096), and after midnight still the
  // day that opened (#14239).
  const today = new Date(await currentServiceDay(venueId, now));

  const [tables, reservationRows] = await Promise.all([
    prisma.table.findMany({ where: { venueId }, select: { id: true } }),
    prisma.reservation.findMany({
      where: {
        venueId,
        date: today,
        status: { notIn: [...NOT_BOOKED_STATUSES] },
      },
      include: {
        combination: { select: { members: { select: { tableId: true } } } },
      },
    }),
  ]);

  const reservationsByTable = new Map<string, Reservation[]>();
  for (const row of reservationRows) {
    const reservation = toReservation(row);
    const occupiedIds = row.combination?.members.length
      ? row.combination.members.map((m) => m.tableId)
      : [reservation.tableId];
    for (const id of occupiedIds) {
      const existing = reservationsByTable.get(id) ?? [];
      reservationsByTable.set(id, [...existing, reservation]);
    }
  }

  return tables.map(({ id: tableId }) => {
    const reservation = selectCurrentReservation(reservationsByTable.get(tableId) ?? [], now);
    return {
      tableId,
      status: deriveTableDisplayStatus({ reservation, hasActiveHold: false, now }),
    };
  });
}

export const tableStatusService = { getSnapshot };
