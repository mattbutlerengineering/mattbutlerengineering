import { TABLE_VALID_TRANSITIONS, partyFitsTable, type Reservation, type Table } from "@mbe/types";

/**
 * The client's one reading of "can this party sit at this table?". The table rule comes from
 * `TABLE_VALID_TRANSITIONS` (the server enforces the same map), so a DIRTY or READY table is
 * never offered — seating it would flip the booking to CONFIRMED and then be rejected.
 */

/** True when the table's state machine allows a move to OCCUPIED (today: only AVAILABLE). */
function tableAcceptsParty(table: Pick<Table, "status">): boolean {
  return TABLE_VALID_TRANSITIONS[table.status].includes("OCCUPIED");
}

export function isSeatableStatus(reservation: Pick<Reservation, "status">): boolean {
  return reservation.status === "PENDING" || reservation.status === "CONFIRMED";
}

/** A table just cleared can go back to the party that left it, while its booking is open (#14683). */
function clearedByMistake(
  reservation: Pick<Reservation, "status" | "leftTableIds">,
  table: Pick<Table, "id" | "status">
): boolean {
  return (
    reservation.status === "CONFIRMED" &&
    table.status === "DIRTY" &&
    Boolean(reservation.leftTableIds?.includes(table.id))
  );
}

/** A party that sat down and left came, so it is no no-show. */
export function canMarkNoShow(reservation: Pick<Reservation, "status" | "leftTableIds">): boolean {
  return reservation.status === "CONFIRMED" && !reservation.leftTableIds?.length;
}

/**
 * Seat Guest shows when status ∈ {PENDING, CONFIRMED} and the party's table can become OCCUPIED.
 * An unknown table (`undefined`) stays seatable — the server is the authority on it.
 */
export function canSeat(
  reservation: Pick<Reservation, "status" | "leftTableIds">,
  table: Pick<Table, "id" | "status"> | undefined
): boolean {
  if (!isSeatableStatus(reservation)) return false;
  return table === undefined || tableAcceptsParty(table) || clearedByMistake(reservation, table);
}

/**
 * Tables the party can be sat at now and that are big enough, smallest fit first. An inactive
 * table is never offered: a deleted floor plan with booking history is archived with its tables
 * set inactive but still AVAILABLE, so status alone would let staff seat a party there.
 */
export function tablesThatFit<
  T extends Pick<Table, "status" | "capacity" | "minCovers" | "maxCovers" | "isActive">,
>(tables: readonly T[], partySize: number): T[] {
  return tables
    .filter(
      (table) => table.isActive && tableAcceptsParty(table) && partyFitsTable(table, partySize)
    )
    .sort((a, b) => a.capacity - b.capacity);
}
