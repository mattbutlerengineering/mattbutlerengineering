import type { Reservation } from "@mbe/types";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** How long staff can take back a table cleared by mistake. */
export const UNDO_WINDOW_MS = 5 * 60_000;

/**
 * Whether the booking's party sat down and its table was cleared within the undo window: it came,
 * so it is no no-show, though its booking still reads CONFIRMED (#14683).
 */
export async function partyJustLeft(
  { id, venueId }: Pick<Reservation, "id" | "venueId">,
  now: Date = new Date()
): Promise<boolean> {
  if (!venueId) return false;
  return inVenueTransaction(prisma, venueId, async (tx) => {
    const sitting = await tx.tableEvent.findFirst({
      where: { venueId, reservationId: id, toStatus: "OCCUPIED" },
      orderBy: { createdAt: "desc" },
      select: { tableId: true, createdAt: true },
    });
    if (!sitting) return false;
    const cleared = await tx.tableEvent.findFirst({
      where: {
        venueId,
        tableId: sitting.tableId,
        toStatus: "DIRTY",
        createdAt: {
          gt: new Date(Math.max(sitting.createdAt.getTime(), now.getTime() - UNDO_WINDOW_MS)),
        },
      },
      select: { id: true },
    });
    return cleared !== null;
  });
}
