/**
 * Completes the booking of a party whose table has just been cleared (#14274). It goes through
 * `transitions.updateByStaff`, the same door as a staff PATCH to COMPLETED, so the visit count,
 * event log and post-visit email follow.
 */
import type { FastifyBaseLogger } from "fastify";
import { captureHandledError } from "@mbe/sentry/node";
import type { ReservationTransitions } from "../transitions/index.js";
import { prisma } from "./database.js";
import { mayHaveLeft } from "./departed-parties.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import type { reservationService } from "./reservation.js";
import type { ReservationEventActor } from "./reservation-events.js";
import { getCurrentVenueId } from "./venue-context-store.js";

export interface DepartedPartyDeps {
  transitions: Pick<ReservationTransitions, "updateByStaff">;
  reservations: Pick<typeof reservationService, "getById">;
  logger: Pick<FastifyBaseLogger, "error" | "warn">;
}

/**
 * The booking seated at this table whose party has now left all of its tables, else null. Only the
 * table's latest sitting counts, so an earlier party's record never reaches a later booking.
 */
async function departedBookingId(tableId: string, now: Date): Promise<string | null> {
  return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
    const table = await tx.table.findUnique({ where: { id: tableId } });
    if (!table?.venueId) return null;
    const venueId = table.venueId;
    const latestSitting = (id: string) =>
      tx.tableEvent.findFirst({
        where: { tableId: id, venueId, toStatus: "OCCUPIED" },
        orderBy: { createdAt: "desc" },
        select: { reservationId: true },
      });

    const reservationId = (await latestSitting(tableId))?.reservationId;
    if (!reservationId) return null;
    const booking = await tx.reservation.findFirst({
      where: { id: reservationId, venueId, status: "CONFIRMED" },
      select: {
        tableId: true,
        startTime: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    });
    if (!booking || !mayHaveLeft(booking, now)) return null;

    const held = [
      ...new Set([booking.tableId, ...(booking.combination?.members ?? []).map((m) => m.tableId)]),
    ];
    // A party moved to another table has not left just because its old one was cleared.
    if (!held.includes(tableId)) return null;

    const inUse = await tx.table.findMany({
      where: { venueId, id: { in: held.filter((id) => id !== tableId) }, status: "OCCUPIED" },
      select: { id: true },
    });
    const sittings = await Promise.all(inUse.map(({ id }) => latestSitting(id)));
    return sittings.some((sitting) => sitting?.reservationId === reservationId)
      ? null
      : reservationId;
  });
}

/** Never throws: the table is already cleared, and a booking left open must not undo that. */
export async function completeDepartedParty(
  tableId: string,
  actor: ReservationEventActor,
  { transitions, reservations, logger }: DepartedPartyDeps,
  now: Date = new Date()
): Promise<void> {
  try {
    const reservationId = await departedBookingId(tableId, now);
    if (!reservationId) return;
    const before = await reservations.getById(reservationId);
    if (!before) return;
    const result = await transitions.updateByStaff(before, { status: "COMPLETED" }, actor);
    if (!result.success) {
      logger.warn(
        { tableId, reservationId, refusal: result.refusal },
        "Completing the departed party's booking was refused"
      );
    }
  } catch (err) {
    logger.error({ err, tableId }, "Completing the departed party's booking failed");
    captureHandledError(err, { tableId });
  }
}
