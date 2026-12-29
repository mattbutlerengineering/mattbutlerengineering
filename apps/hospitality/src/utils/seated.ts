import type { Reservation, Table, TableStatus } from "@mbe/types";

/**
 * "Seated" is derived, never stored (audit A4): a CONFIRMED reservation whose authoritative
 * table — the tables list, not the copy embedded on the reservation — is OCCUPIED, while the
 * clock sits inside [startTime − 15 min, endTime]. The early window covers parties sat a little
 * ahead of their slot; the end is the reservation's own, so a lingering table that turns
 * OCCUPIED for the next party never marks the finished one. A party sat earlier than that, or still
 * there after its end (#14828), counts only when the table history names it (`seatedTableIds`): the
 * table may hold other guests.
 */

/** How early a party may be sat and still read as seated for its reservation. */
export const SEATED_EARLY_WINDOW_MS = 15 * 60_000;

type SeatedReservation = Pick<Reservation, "status" | "startTime" | "endTime" | "seatedTableIds">;

export function isSeated(
  reservation: SeatedReservation,
  tableStatus: TableStatus | undefined,
  now: Date
): boolean {
  if (reservation.status !== "CONFIRMED" || tableStatus !== "OCCUPIED") return false;
  const start = new Date(reservation.startTime).getTime();
  const end = new Date(reservation.endTime).getTime();
  const at = now.getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(at)) return false;
  const knownSeated = Boolean(reservation.seatedTableIds?.length);
  return knownSeated || (at >= start - SEATED_EARLY_WINDOW_MS && at <= end);
}

/**
 * Ids of the reservations seated at `now`, resolving each table by `tableId` (absent → not seated).
 * A table the history names a party at has no other: the next booking there is still waiting for it.
 */
export function seatedReservationIds(
  reservations: readonly (SeatedReservation &
    Pick<Reservation, "id" | "tableId" | "combinedTableIds">)[],
  tables: readonly Pick<Table, "id" | "status">[],
  now: Date
): ReadonlySet<string> {
  const statusByTableId = new Map(tables.map((table) => [table.id, table.status]));
  const seated = reservations.filter((r) => isSeated(r, statusByTableId.get(r.tableId), now));
  const taken = new Set(seated.flatMap((r) => r.seatedTableIds ?? []));
  return new Set(
    seated
      .filter(
        (r) =>
          r.seatedTableIds?.length ||
          ![r.tableId, ...(r.combinedTableIds ?? [])].some((id) => taken.has(id))
      )
      .map((reservation) => reservation.id)
  );
}
