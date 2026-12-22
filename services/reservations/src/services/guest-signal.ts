import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { recordReservationEvent, guestActor } from "./reservation-events.js";
import { canSignal, type CanSignalResult, type GuestSignalKind } from "./can-signal.js";

function tallyGuestSignals(rows: Array<{ toState: unknown }>): { late: number; arrived: number } {
  let late = 0;
  let arrived = 0;
  for (const row of rows) {
    const signal = (row.toState as { signal?: string } | null)?.signal;
    if (signal === "arrived") arrived += 1;
    else if (signal === "running-late") late += 1;
  }
  return { late, arrived };
}

/** How many of each signal this reservation has already sent (read inside the venue context). */
export async function countGuestSignals(
  reservationId: string
): Promise<{ late: number; arrived: number }> {
  const rows = await prisma.reservationEvent.findMany({
    where: { reservationId, kind: "guest_signal" },
    select: { toState: true },
  });
  return tallyGuestSignals(rows);
}

/** Appends the signal to the reservation history. Never touches the reservation row. */
export async function recordGuestSignal(input: {
  reservationId: string;
  venueId: string;
  guestId: string | null;
  kind: GuestSignalKind;
  minutes?: number;
}): Promise<void> {
  await inVenueTransaction(prisma, input.venueId, async (tx) => {
    await recordReservationEvent(tx, {
      reservationId: input.reservationId,
      venueId: input.venueId,
      kind: "guest_signal",
      actor: guestActor(input.guestId),
      to: {
        signal: input.kind,
        ...(input.minutes === undefined ? {} : { minutes: input.minutes }),
      },
    });
  });
}

/**
 * Serializes cap check + insert for a reservation inside one venue transaction
 * so concurrent POSTs cannot bypass MAX_LATE_SIGNALS / MAX_ARRIVED_SIGNALS.
 */
export async function recordGuestSignalIfAllowed(input: {
  reservationId: string;
  venueId: string;
  guestId: string | null;
  status: string;
  startTime: string;
  timezone: string;
  now: Date;
  kind: GuestSignalKind;
  minutes?: number;
}): Promise<CanSignalResult> {
  return inVenueTransaction(prisma, input.venueId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${input.reservationId} FOR UPDATE`;
    const rows = await tx.reservationEvent.findMany({
      where: { reservationId: input.reservationId, kind: "guest_signal" },
      select: { toState: true },
    });
    const verdict = canSignal({
      status: input.status,
      startTime: input.startTime,
      timezone: input.timezone,
      now: input.now,
      kind: input.kind,
      priorSignals: tallyGuestSignals(rows),
    });
    if (!verdict.ok) return verdict;
    await recordReservationEvent(tx, {
      reservationId: input.reservationId,
      venueId: input.venueId,
      kind: "guest_signal",
      actor: guestActor(input.guestId),
      to: {
        signal: input.kind,
        ...(input.minutes === undefined ? {} : { minutes: input.minutes }),
      },
    });
    return verdict;
  });
}
