import type { Prisma, ReservationStatus } from "../generated/prisma/index.js";
import { owesRefund, refundOwedCents } from "./closure-deposit.js";

type OutcomeRow = Prisma.ClosureOutcomeCreateManyInput;

/**
 * Of the bookings a closure affects, the event tables whose deposit would stay with the event
 * because another of its tables is not affected. The preview must not promise that money back.
 */
export async function depositsStayingWithEvent(
  tx: Pick<Prisma.TransactionClient, "reservation">,
  venueId: string,
  holders: ReadonlyArray<{ id: string; eventId: string | null }>,
  affected: ReadonlySet<string>
): Promise<ReadonlySet<string>> {
  const held = holders.filter((table) => table.eventId && affected.has(table.id));
  if (held.length === 0) return new Set();
  const staying = await tx.reservation.findMany({
    where: {
      venueId,
      eventId: { in: held.flatMap((table) => table.eventId ?? []) },
      id: { notIn: [...affected] },
      status: { in: [...STAYING_STATUSES] },
    },
    select: { eventId: true },
  });
  const events = new Set(staying.map((table) => table.eventId));
  return new Set(held.filter((table) => events.has(table.eventId)).map((table) => table.id));
}

/** Statuses of an event table that keeps the event, and so its deposit, going. */
const STAYING_STATUSES = new Set<ReservationStatus>(["CONFIRMED", "COMPLETED"]);

/**
 * A Big Table event's deposit covers the whole event but hangs off one table (#14701). When a
 * closure cancels that table and others stay, moves the deposit to one that stays and refunds
 * nothing; when every table goes, the deposit is refunded with the one that holds it.
 *
 * Returns `rows` with the refund of each cancelled event table set from a read under a lock: a
 * guest cancelling a table at the same moment moves the deposit too (#14343).
 */
export async function keepEventDeposits(
  tx: Pick<Prisma.TransactionClient, "deposit" | "reservation" | "$queryRaw">,
  venueId: string,
  rows: OutcomeRow[]
): Promise<OutcomeRow[]> {
  const cancelled = rows.filter((row) => row.action === "cancel").map((row) => row.reservationId);
  if (cancelled.length === 0) return rows;
  const tables = await tx.reservation.findMany({
    where: { venueId, id: { in: cancelled }, eventId: { not: null } },
    select: { eventId: true },
  });
  const eventIds = [...new Set(tables.flatMap((table) => table.eventId ?? []))];
  if (eventIds.length === 0) return rows;

  await tx.$queryRaw`SELECT id FROM reservations WHERE venue_id = ${venueId} AND event_id = ANY(${eventIds}) ORDER BY id FOR UPDATE`;
  const locked = await tx.reservation.findMany({
    where: { venueId, eventId: { in: eventIds } },
    select: { id: true, eventId: true, status: true, deposit: true },
    orderBy: { id: "asc" },
  });

  const going = new Set(cancelled);
  /** Null for a saved card: it is released, with no money to give back. */
  const owedCents = new Map<string, number | null>();
  for (const eventId of eventIds) {
    const event = locked.filter((table) => table.eventId === eventId);
    const holder = event.find((table) => table.deposit && going.has(table.id));
    if (!holder?.deposit) continue;
    const staying = event.filter(
      (table) => !going.has(table.id) && STAYING_STATUSES.has(table.status)
    );
    const heir = staying.find((table) => table.status === "CONFIRMED") ?? staying[0];
    if (heir) {
      await tx.deposit.update({
        where: { id: holder.deposit.id },
        data: { reservationId: heir.id },
      });
    } else if (owesRefund(holder.deposit)) {
      owedCents.set(
        holder.id,
        holder.deposit.stripePaymentIntentId ? refundOwedCents(holder.deposit) : null
      );
    }
  }

  const eventTableIds = new Set(locked.map((table) => table.id));
  return rows.map((row) => {
    if (row.action !== "cancel" || !eventTableIds.has(row.reservationId)) return row;
    return {
      ...row,
      refund: owedCents.has(row.reservationId) ? "pending" : "none",
      refundCents: owedCents.get(row.reservationId) ?? null,
    };
  });
}
