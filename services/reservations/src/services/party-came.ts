import type { Reservation } from "@mbe/types";
import { prisma } from "./database.js";
import { mayHaveLeft } from "./departed-parties.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** How long staff can take back a table cleared by mistake. */
export const UNDO_WINDOW_MS = 5 * 60_000;

/** What a staff write that needs `despiteSeating` answers without it. */
export const PARTY_WAS_SEATED_DETAIL =
  "This party is on record as seated. Send despiteSeating to go ahead anyway.";

/**
 * Whether the booking's party is on record as seated, and has left or still sits there: it came,
 * though its booking can still read CONFIRMED (#14683, #15086). It stays that way when the booking is
 * edited inside the undo window, so this has no time limit (#15077). A sitting that ended well ahead
 * of the booking's time does not count: the booking was moved, and is a visit still to come. The
 * record can be wrong, as when the wrong booking was seated, so staff may go ahead regardless.
 */
export async function partyCame(
  { id, venueId, startTime }: Pick<Reservation, "id" | "venueId" | "startTime">,
  now = new Date()
): Promise<boolean> {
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
    return clears.some((clear) => mayHaveLeft(booking, clear?.createdAt ?? now));
  });
}
