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
    const sittings = await tx.tableEvent.findMany({
      where: { venueId, reservationId: id, toStatus: "OCCUPIED" },
      select: { tableId: true, createdAt: true },
    });
    if (sittings.length === 0) return false;
    const clears = await tx.tableEvent.findMany({
      where: {
        venueId,
        tableId: { in: [...new Set(sittings.map((s) => s.tableId))] },
        toStatus: "DIRTY",
        createdAt: { gt: new Date(now.getTime() - UNDO_WINDOW_MS) },
      },
      select: { tableId: true, createdAt: true },
    });
    // Not when it sat down there again after the clear.
    return clears.some((clear) => {
      const here = sittings.filter((s) => s.tableId === clear.tableId);
      return here.every((s) => s.createdAt < clear.createdAt);
    });
  });
}
