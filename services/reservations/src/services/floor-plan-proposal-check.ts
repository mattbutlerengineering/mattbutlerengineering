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
  readonly guestName: string | null;
  readonly date: Date;
  readonly startTime: Date;
  readonly partySize: number;
}

type UpdateRow = Extract<FloorPlanProposalRow, { op: "update" }>;

function isMove(row: UpdateRow, table: CheckedTable): boolean {
  const at = table.shapeMetadata as Partial<TableShapeMetadata> | null;
  return (row.x !== undefined && row.x !== at?.x) || (row.y !== undefined && row.y !== at?.y);
}

/** The reason a row is refused and the bookings behind it, or null when it is fine. */
function refusalOf(
  row: Exclude<FloorPlanProposalRow, { op: "add" }>,
  table: CheckedTable,
  bookings: readonly CheckedBooking[]
): Pick<FloorPlanBlocked, "reason"> & { affected: readonly CheckedBooking[] } {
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
 * The rows a booking holds: removing or moving a booked table, or cutting its
 * seats below a booked party. `tables` holds every table the rows name.
 */
export function checkProposalRows(
  rows: readonly FloorPlanProposalRow[],
  tables: readonly CheckedTable[],
  bookings: readonly CheckedBooking[]
): FloorPlanBlocked[] {
  const byId = new Map(tables.map((t) => [t.id, t]));
  return rows.flatMap((row) => {
    if (row.op === "add") return [];
    const table = byId.get(row.tableId);
    if (!table) return [];
    const { reason, affected } = refusalOf(
      row,
      table,
      bookings.filter((b) => b.tableId === table.id)
    );
    if (affected.length === 0) return [];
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
