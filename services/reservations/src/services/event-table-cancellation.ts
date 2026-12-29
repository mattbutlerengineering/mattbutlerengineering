import type { Reservation } from "@mbe/types";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import {
  recordReservationEvent,
  toEventState,
  type ReservationEventActor,
} from "./reservation-events.js";
import { toReservation } from "./serializers.js";
import { expireActiveTimeUpgradeAuthorizations } from "./time-upgrade-authorization.js";

export type EventTableCancellation =
  /** Not a table of an accepted event, or the event's last one: an ordinary cancel. */
  | { kind: "ordinary" }
  /** The event goes on at its other tables, and keeps its deposit. */
  | { kind: "released"; reservation: Reservation }
  /** A concurrent request already moved this table off CONFIRMED. */
  | { kind: "lost" };

/**
 * Cancels one table of a Big Table event that still has others (#14343). The deposit covers the
 * whole event but hangs off one table, so it moves to a table that stays. Whichever table goes
 * last then finds it and settles it the ordinary way.
 *
 * The status write happens here, under a lock on the event's rows, rather than after the check:
 * two tables cancelled at once would otherwise each count on the other to refund the deposit.
 */
export async function cancelEventTable(
  reservation: Reservation,
  cancellation: { reason?: string; note?: string; actor: ReservationEventActor }
): Promise<EventTableCancellation> {
  const { id, venueId } = reservation;
  if (!venueId || reservation.status !== "CONFIRMED") return { kind: "ordinary" };

  const row = await prisma.reservation.findUnique({ where: { id }, select: { eventId: true } });
  const eventId = row?.eventId;
  if (!eventId) return { kind: "ordinary" };

  return inVenueTransaction(prisma, venueId, async (tx): Promise<EventTableCancellation> => {
    await tx.$queryRaw`SELECT id FROM reservations WHERE venue_id = ${venueId} AND event_id = ${eventId} ORDER BY id FOR UPDATE`;
    // A completed table counts too: the party came, so the event's deposit is not refunded.
    const live = await tx.reservation.findMany({
      where: { venueId, eventId, status: { in: ["CONFIRMED", "COMPLETED"] } },
      orderBy: { id: "asc" },
    });
    const before = live.find((table) => table.id === id && table.status === "CONFIRMED");
    if (!before) return { kind: "lost" };
    const others = live.filter((table) => table.id !== id);
    const heir = others.find((table) => table.status === "CONFIRMED") ?? others[0];
    if (!heir) return { kind: "ordinary" };

    const after = await tx.reservation.update({
      where: { id },
      data: {
        status: "CANCELLED",
        ...(cancellation.reason !== undefined && { cancellationReason: cancellation.reason }),
        ...(cancellation.note !== undefined && { cancellationNote: cancellation.note }),
      },
      include: { table: true },
    });
    await tx.deposit.updateMany({
      where: { reservationId: id },
      data: { reservationId: heir.id },
    });
    await expireActiveTimeUpgradeAuthorizations(tx, {
      venueId,
      reservationId: id,
      reason: "cancelled",
    });
    await recordReservationEvent(tx, {
      reservationId: id,
      venueId,
      kind: "cancelled",
      actor: cancellation.actor,
      from: toEventState(before),
      to: toEventState(after),
    });
    return { kind: "released", reservation: toReservation(after) };
  });
}
