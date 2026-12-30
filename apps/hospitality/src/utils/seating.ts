import {
  TABLE_VALID_TRANSITIONS,
  partyFitsTable,
  type Reservation,
  type Table,
  type TableCombination,
} from "@mbe/types";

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

/** Somewhere to seat a party: one table, or tables that join. */
export interface SeatingPlace {
  id: string;
  name: string;
  /** A single table's number, shown in place of its name where the floor plan does. */
  tableNumber?: Table["tableNumber"];
  seats: number;
  /** Every table the party takes; the first stands for a join in the booking. */
  tableIds: readonly [string, ...string[]];
  combinationId?: string;
}

export function placeOfTable({ id, name, tableNumber, capacity }: Table): SeatingPlace {
  return { id, name, tableNumber, seats: capacity, tableIds: [id] };
}

export function isPausedPlace(place: SeatingPlace, pausedTableIds: ReadonlySet<string>): boolean {
  return place.tableIds.some((id) => pausedTableIds.has(id));
}

/** {@link tablesThatFit}, then the joins the party fits whose tables can all be sat at now. */
export function placesThatFit(
  tables: readonly Table[],
  combinations: readonly Pick<
    TableCombination,
    "id" | "name" | "tableIds" | "minSeats" | "maxSeats" | "isActive"
  >[],
  partySize: number
): SeatingPlace[] {
  const free = new Set(
    tables.filter((table) => table.isActive && tableAcceptsParty(table)).map(({ id }) => id)
  );
  const joins = combinations
    .filter((c) => c.isActive && c.minSeats <= partySize && partySize <= c.maxSeats)
    .sort((a, b) => a.maxSeats - b.maxSeats)
    .flatMap(({ id, name, maxSeats, tableIds: [first, ...rest] }): SeatingPlace[] =>
      first !== undefined && [first, ...rest].every((tableId) => free.has(tableId))
        ? [{ id, name, seats: maxSeats, tableIds: [first, ...rest], combinationId: id }]
        : []
    );
  return [...tablesThatFit(tables, partySize).map(placeOfTable), ...joins];
}
