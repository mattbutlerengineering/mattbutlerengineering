import {
  RESERVED_SOON_WINDOW_MINUTES,
  type Reservation,
  type Table,
  type TableDisplayStatus,
} from "@mbe/types";

type FloorBooking = Pick<
  Reservation,
  "tableId" | "combinedTableIds" | "leftTableIds" | "status" | "startTime" | "endTime"
>;

/**
 * What each table shows at `now` (#14362): in use and needs-bussing come from the table itself, and
 * a free one is reserved from half an hour before a booking on it until that booking ends or its
 * party leaves, so a late guest's table stays theirs without reading as seated.
 */
export function floorStatuses(
  tables: readonly Pick<Table, "id" | "status">[],
  bookings: readonly FloorBooking[],
  now: Date
): Map<string, TableDisplayStatus> {
  const soon = now.getTime() + RESERVED_SOON_WINDOW_MINUTES * 60_000;
  const reserved = new Set(
    bookings
      .filter((b) => b.status === "CONFIRMED" || b.status === "PENDING")
      .filter((b) => Date.parse(b.startTime) <= soon && Date.parse(b.endTime) > now.getTime())
      .flatMap((b) =>
        [b.tableId, ...(b.combinedTableIds ?? [])].filter((id) => !b.leftTableIds?.includes(id))
      )
  );
  return new Map(
    tables.map(({ id, status }) => {
      if (status === "OCCUPIED") return [id, "seated"];
      if (status === "DIRTY") return [id, "needs-bussing"];
      return [id, reserved.has(id) ? "reserved-soon" : "available"];
    })
  );
}

/**
 * `floorStatuses` over the bookings once they are known. Until then the live feed says which free
 * tables are spoken for. It never wins after that: each of its deltas reads only the booking that
 * changed, so one for next week calls a seated table available (#15252).
 */
export function liveFloorStatuses(
  tables: readonly Pick<Table, "id" | "status">[],
  bookings: readonly FloorBooking[] | undefined,
  now: Date,
  feed: ReadonlyMap<string, TableDisplayStatus>
): Map<string, TableDisplayStatus> {
  const next = floorStatuses(tables, bookings ?? [], now);
  if (bookings) return next;
  for (const [id, shown] of next) {
    if (shown === "available") next.set(id, feed.get(id) ?? shown);
  }
  return next;
}
