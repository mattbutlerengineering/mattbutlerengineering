import type { FloorPlanBlocked, FloorPlanProposalRow, TableShapeMetadata } from "@mbe/types";

/** What the rules read from a table on the plan. */
export interface CheckedTable {
  readonly id: string;
  readonly name: string;
  readonly capacity: number;
  readonly shapeMetadata: unknown;
}

/** An upcoming booking (see `upcomingReservationWhere`) on one of those tables. */
export interface CheckedBooking {
  readonly id: string;
  readonly tableId: string;
  readonly occupiedTableIds?: readonly string[];
  readonly guestName: string | null;
  readonly date: Date;
  readonly startTime: Date;
  readonly partySize: number;
}

/** An unexpired checkout hold on one of those tables: a booking not made yet. */
export interface CheckedHold {
  readonly tableId: string;
  readonly occupiedTableIds?: readonly string[];
  readonly partySize: number;
}

function affectsTable(
  item: { readonly tableId: string; readonly occupiedTableIds?: readonly string[] },
  tableId: string
): boolean {
  return item.tableId === tableId || Boolean(item.occupiedTableIds?.includes(tableId));
}

type UpdateRow = Extract<FloorPlanProposalRow, { op: "update" }>;

function isMove(row: UpdateRow, table: CheckedTable): boolean {
  const at = table.shapeMetadata as Partial<TableShapeMetadata> | null;
  return (row.x !== undefined && row.x !== at?.x) || (row.y !== undefined && row.y !== at?.y);
}

/** The reason a row would be refused and which of `parties` stand in its way. */
function refusalOf<P extends { readonly partySize: number }>(
  row: Exclude<FloorPlanProposalRow, { op: "add" }>,
  table: CheckedTable,
  bookings: readonly P[]
): Pick<FloorPlanBlocked, "reason"> & { affected: readonly P[] } {
  if (row.op === "remove" || isMove(row, table)) {
    return { reason: "has_upcoming", affected: bookings };
  }
  const { seats } = row;
  const affected =
    seats !== undefined && seats < table.capacity
      ? bookings.filter((b) => b.partySize > seats)
      : [];
  return { reason: "seats_below_party", affected };
}

/**
 * The rows a booking or a checkout hold stands in the way of: removing or moving
 * its table, or cutting the seats below its party. A booked table lists the
 * bookings; a held one lists none. `tables` holds every table the rows name.
 */
export function checkProposalRows(
  rows: readonly FloorPlanProposalRow[],
  tables: readonly CheckedTable[],
  bookings: readonly CheckedBooking[],
  holds: readonly CheckedHold[] = []
): FloorPlanBlocked[] {
  const byId = new Map(tables.map((t) => [t.id, t]));
  return rows.flatMap((row) => {
    if (row.op === "add") return [];
    const table = byId.get(row.tableId);
    if (!table) return [];
    const { reason, affected } = refusalOf(
      row,
      table,
      bookings.filter((b) => affectsTable(b, table.id))
    );
    if (affected.length === 0) {
      const held = holds.filter((h) => affectsTable(h, table.id));
      return refusalOf(row, table, held).affected.length === 0
        ? []
        : [{ tableId: table.id, tableName: table.name, reason: "being_booked", bookings: [] }];
    }
    return [
      {
        tableId: table.id,
        tableName: table.name,
        reason,
        bookings: affected.map((b) => ({
          reservationId: b.id,
          guestName: b.guestName,
          date: b.date.toISOString().slice(0, 10),
          startTime: b.startTime.toISOString(),
          partySize: b.partySize,
        })),
      },
    ];
  });
}
