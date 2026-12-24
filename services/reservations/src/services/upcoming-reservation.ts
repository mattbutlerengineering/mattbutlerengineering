import type { Prisma } from "../generated/prisma/index.js";

/** Statuses of a booking that is over or never happened: it does not hold a table. */
const SETTLED_STATUSES = ["CANCELLED", "NO_SHOW", "COMPLETED"] as const;

/**
 * The bookings that still hold one of `tableIds`: not settled, and not yet ended
 * (a seated party counts). The one rule behind refusing to delete a floor plan
 * and behind blocking a floor plan proposal.
 */
export function upcomingReservationWhere(
  tableIds: readonly string[],
  now: Date = new Date()
): Prisma.ReservationWhereInput {
  const ids = [...tableIds];
  return {
    OR: [
      { tableId: { in: ids } },
      { combination: { members: { some: { tableId: { in: ids } } } } },
    ],
    status: { notIn: [...SETTLED_STATUSES] },
    endTime: { gt: now },
  };
}
