import type { Reservation } from "@mbe/types";
import { prisma } from "./database.js";
import { mayHaveLeft } from "./departed-parties.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** How long staff can take back a table cleared by mistake. */
export const UNDO_WINDOW_MS = 5 * 60_000;

/**
 * Whether the booking's party sat down and its table was cleared: it came, so it is no no-show,
 * though its booking can still read CONFIRMED (#14683). It stays that way when the booking is edited
 * inside the undo window, so this has no time limit (#15077). A clear well ahead of the booking's
 * time does not count: the booking was moved, and is a visit still to come.
 */
export async function partyHasLeft({
  id,
  venueId,
  startTime,
}: Pick<Reservation, "id" | "venueId" | "startTime">): Promise<boolean> {
  if (!venueId) return false;
  return inVenueTransaction(prisma, venueId, async (tx) => {
    const sittings = await tx.tableEvent.findMany({
      where: { venueId, reservationId: id, toStatus: "OCCUPIED" },
      orderBy: { createdAt: "asc" },
      select: { tableId: true, createdAt: true },
    });
    const lastSat = new Map(sittings.map((s) => [s.tableId, s.createdAt]));
    // The first clear after it sat down is its own; a later one ended another party's meal.
    const clears = await Promise.all(
      [...lastSat].map(([tableId, satAt]) =>
        tx.tableEvent.findFirst({
          where: { venueId, tableId, toStatus: "DIRTY", createdAt: { gt: satAt } },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        })
      )
    );
    const booking = { startTime: new Date(startTime) };
    return clears.some((clear) => clear !== null && mayHaveLeft(booking, clear.createdAt));
  });
}
