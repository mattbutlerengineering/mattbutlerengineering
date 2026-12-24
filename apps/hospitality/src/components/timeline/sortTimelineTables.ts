import type { Reservation, Table } from "@mbe/types";

/**
 * Stably partitions timeline tables so tables with at least one rendered
 * reservation appear above tables without reservations, preserving original
 * relative order within each group.
 *
 * Matches every reservation passed to `TimelineGrid` (including CANCELLED and
 * NO_SHOW, which the grid still renders as blocks) and also treats constituent
 * `combinedTableIds` on multi-table bookings as reserved. Returns the original
 * array reference when empty, single-row, or already partitioned.
 */
export function sortTimelineTables<T extends Pick<Table, "id">>(
  tables: readonly T[],
  reservations: readonly Pick<Reservation, "tableId" | "combinedTableIds">[]
): readonly T[] {
  if (tables.length <= 1 || reservations.length === 0) {
    return tables;
  }

  const reservedTableIds = new Set<string>();
  for (const reservation of reservations) {
    reservedTableIds.add(reservation.tableId);
    if (reservation.combinedTableIds) {
      for (const id of reservation.combinedTableIds) {
        reservedTableIds.add(id);
      }
    }
  }

  const reserved: T[] = [];
  const unreserved: T[] = [];
  let seenUnreserved = false;
  let needsReorder = false;

  for (const table of tables) {
    if (reservedTableIds.has(table.id)) {
      if (seenUnreserved) needsReorder = true;
      reserved.push(table);
    } else {
      seenUnreserved = true;
      unreserved.push(table);
    }
  }

  if (!needsReorder) {
    return tables;
  }

  return [...reserved, ...unreserved];
}
