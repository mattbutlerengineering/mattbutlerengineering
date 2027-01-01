import { tableMachine } from "../../services/table-state-machine.js";
import type { NightReservation, NightState, NightTable, Suggestion } from "./types.js";

/** Phases in which a reservation still claims its table. */
const HOLDING_PHASES = new Set(["booked", "arrived", "seated"]);

function reservationHoldsTable(r: NightReservation, tableId: string): boolean {
  return r.tableId === tableId || Boolean(r.occupiedTableIds?.includes(tableId));
}

export function fits(table: NightTable, partySize: number): boolean {
  return partySize >= table.minCovers && partySize <= (table.maxCovers ?? table.capacity);
}

function tableAvailabilityBlocker(
  state: NightState,
  table: NightTable,
  ignoreReservationId?: string
): string | null {
  if (!table.isActive) return "table inactive";
  // Reuse the real table state machine: only a table that may move to OCCUPIED can be sat.
  if (!tableMachine.canTransition(table.status, "OCCUPIED")) return `table is ${table.status}`;
  const holder = state.reservations.find(
    (r) =>
      r.id !== ignoreReservationId &&
      reservationHoldsTable(r, table.id) &&
      HOLDING_PHASES.has(r.phase)
  );
  if (holder) return `table already held by reservation ${holder.id}`;
  return null;
}

/** Why `tableId` cannot be sat right now regardless of party size, or null if it is free. */
export function tableFreeBlocker(
  state: NightState,
  tableId: string,
  ignoreReservationId?: string
): string | null {
  const table = state.tables.find((t) => t.id === tableId);
  if (!table) return "unknown table";
  return tableAvailabilityBlocker(state, table, ignoreReservationId);
}

/** Why `partySize` cannot take `table` right now, or null if it can. `ignoreReservationId` is the party being moved. */
export function tableBlocker(
  state: NightState,
  tableId: string,
  partySize: number,
  ignoreReservationId?: string
): string | null {
  const table = state.tables.find((t) => t.id === tableId);
  if (!table) return "unknown table";
  const availabilityBlocker = tableAvailabilityBlocker(state, table, ignoreReservationId);
  if (availabilityBlocker !== null) return availabilityBlocker;
  if (!fits(table, partySize)) return "party size outside table capacity";
  return null;
}

/** The reason a suggestion would hurt the host if followed at this state, or null if it is safe. */
export function harmReason(state: NightState, suggestion: Suggestion): string | null {
  if (suggestion.kind === "reseat") {
    const reservation = state.reservations.find((r) => r.id === suggestion.reservationId);
    if (!reservation) return "unknown reservation";
    if (reservation.phase !== "booked" && reservation.phase !== "arrived") {
      return `reservation is ${reservation.phase}`;
    }
    if ((reservation.occupiedTableIds?.length ?? 0) > 1) {
      return "reservation spans a table combination";
    }
    return tableBlocker(state, suggestion.toTableId, reservation.partySize, reservation.id);
  }
  const entry = state.waitlist.find((w) => w.id === suggestion.entryId);
  if (!entry) return "unknown waitlist entry";
  if (entry.status !== "waiting") return `entry is ${entry.status}`;
  return tableBlocker(state, suggestion.tableId, entry.partySize);
}

export function sameMove(a: Suggestion, b: Suggestion): boolean {
  if (a.kind === "reseat" && b.kind === "reseat") {
    return a.reservationId === b.reservationId && a.toTableId === b.toTableId;
  }
  if (a.kind === "waitlist_offer" && b.kind === "waitlist_offer") {
    return a.entryId === b.entryId && a.tableId === b.tableId;
  }
  return false;
}
