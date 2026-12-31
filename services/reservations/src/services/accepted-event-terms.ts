import type { Reservation } from "@mbe/types";
import { prisma } from "./database.js";
import type { VenuePolicy } from "./venue.js";

/** What a guest accepted a Big Table proposal under (#15534). */
export type AcceptedEventTerms = {
  freeCancellationHours: number | null;
  lateCancellationFeePercent: number | null;
  noShowFeePercent: number | null;
};

export const acceptedTermsOf = (
  policy: Partial<AcceptedEventTerms> | null
): AcceptedEventTerms => ({
  freeCancellationHours: policy?.freeCancellationHours ?? null,
  lateCancellationFeePercent: policy?.lateCancellationFeePercent ?? null,
  noShowFeePercent: policy?.noShowFeePercent ?? null,
});

export function readAcceptedTerms(value: unknown): AcceptedEventTerms | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" ? x : null);
  return {
    freeCancellationHours: num(v.freeCancellationHours),
    lateCancellationFeePercent: num(v.lateCancellationFeePercent),
    noShowFeePercent: num(v.noShowFeePercent),
  };
}

/**
 * The terms an event table's guest accepted, read from whichever table is cancelled. `null` for an
 * ordinary booking or an event accepted before terms were kept: those use the venue's policy.
 */
export async function acceptedTermsForReservation(
  reservation: Reservation
): Promise<AcceptedEventTerms | null> {
  if (!reservation.venueId) return null;
  const row = await prisma.reservation.findUnique({
    where: { id: reservation.id },
    select: { eventId: true },
  });
  if (!row?.eventId) return null;
  const proposal = await prisma.eventProposal.findFirst({
    where: { venueId: reservation.venueId, eventId: row.eventId, status: "ACCEPTED" },
    select: { acceptedTerms: true },
  });
  return readAcceptedTerms(proposal?.acceptedTerms);
}

/** The venue's policy with an accepted event's terms laid over it. */
export const withAcceptedTerms = (
  policy: VenuePolicy | null,
  terms: AcceptedEventTerms | null
): VenuePolicy | null => (terms && policy ? { ...policy, ...terms } : policy);
