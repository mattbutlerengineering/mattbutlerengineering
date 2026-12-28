import { tableMaxCovers, type PartyFitTable } from "@mbe/types";

/** A booking that is being changed: the one table it holds, and the party it was accepted for. */
export interface HeldTable {
  tableId: string;
  partySize: number;
}

/**
 * Whether a booking's own table goes on taking it: the party it was accepted for does, and so does
 * a smaller one that is still over the table's limit (#14523). Any other size is judged as new.
 */
export function heldTableTakes(
  table: PartyFitTable,
  heldPartySize: number,
  partySize: number
): boolean {
  return (
    partySize === heldPartySize || (partySize < heldPartySize && partySize > tableMaxCovers(table))
  );
}

/** The snapshot with the booking's own table taking `partySize`, when {@link heldTableTakes} says so. */
export function withHeldTable<
  T extends PartyFitTable & { id: string },
  S extends { tables: readonly T[] },
>(snapshot: S, held: HeldTable | null | undefined, partySize: number): S {
  if (!held) return snapshot;
  return {
    ...snapshot,
    tables: snapshot.tables.map((table) =>
      table.id === held.tableId && heldTableTakes(table, held.partySize, partySize)
        ? {
            ...table,
            minCovers: Math.min(table.minCovers, partySize),
            maxCovers: Math.max(tableMaxCovers(table), partySize),
          }
        : table
    ),
  };
}
