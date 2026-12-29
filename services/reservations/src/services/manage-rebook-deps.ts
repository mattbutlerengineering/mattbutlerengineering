import { resolveGuestNoticeLocale, type Guest, type Reservation } from "@mbe/types";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import { outcomeGuestMessage } from "./closure-outcome-link.js";
import { confirmHold } from "./confirm-hold.js";
import { prisma } from "./database.js";
import { assessGuestReliability } from "./guest-reliability.js";
import { guestService } from "./guest.js";
import { holdService } from "./hold.js";
import type { RebookDeps } from "./manage-rebook-types.js";
import { venueService } from "./venue.js";

/**
 * Whether a new booking would need a deposit, mirroring the widget's
 * `effectiveDepositPolicy` (apps/hospitality): a deposit amount is configured
 * AND either the venue's general policy is enabled or the guest is risky. The
 * server cannot see the widget's Stripe publishable key, so it fails closed
 * and treats a configured deposit as required.
 */
export async function rebookRequiresDeposit(
  venueId: string,
  reservation: Pick<Reservation, "guestEmail" | "guestPhone">,
  /** The guest the caller already knows this booking is for; contact is not looked up then. */
  record?: Guest | null
): Promise<boolean> {
  const policy = await venueService.getPolicyById(venueId);
  if (!policy || policy.depositAmountCents == null) return false;
  if (policy.depositEnabled) return true;

  const venue = await venueService.getById(venueId);
  const settings = venue?.settings ?? null;
  const guest = record ?? (await findGuestByContact(venueId, reservation));
  return guest !== null && assessGuestReliability(guest, settings) === "risky";
}

/**
 * The guest a booking with this contact joins, email before phone (as `resolveGuestLink`). Both
 * lookups run whenever their input is present, so timing does not tell a known contact apart.
 */
async function findGuestByContact(
  venueId: string,
  { guestEmail, guestPhone }: Pick<Reservation, "guestEmail" | "guestPhone">
): Promise<Guest | null> {
  const [byEmail, byPhone] = await Promise.all([
    guestEmail ? guestService.findByEmail(venueId, guestEmail) : null,
    guestPhone ? guestService.findByPhone(venueId, guestPhone) : null,
  ]);
  return byEmail ?? byPhone;
}

export const defaultRebookDeps: RebookDeps = {
  findCancelOutcome: async (reservationId, venueId) => {
    const row = await prisma.closureOutcome.findFirst({
      where: { reservationId, venueId, action: "cancel" },
      select: {
        id: true,
        refund: true,
        rebookedReservationId: true,
        dateException: { select: { guestMessage: true } },
        availabilityBlock: { select: { guestMessage: true } },
        reservation: {
          select: {
            locale: true,
            experience: true,
            deposit: { select: { stripePaymentIntentId: true } },
          },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      // A card that was only saved is released, not refunded: nothing was charged (#14351).
      refund: row.reservation.deposit?.stripePaymentIntentId ? row.refund : "none",
      rebookedReservationId: row.rebookedReservationId,
      guestMessage: outcomeGuestMessage(row),
      locale: resolveGuestNoticeLocale(row.reservation.locale),
      experience: Boolean(row.reservation.experience),
    };
  },
  findRebooked: async (reservationId) => {
    const row = await prisma.reservation.findUnique({
      where: { id: reservationId },
      select: { id: true, startTime: true, status: true },
    });
    return row && row.status !== "CANCELLED" ? { id: row.id, startTime: row.startTime } : null;
  },
  requiresDeposit: rebookRequiresDeposit,
  loadSnapshot: (venueId, from, to, now) => loadAvailabilitySnapshot(venueId, from, to, now),
  createHold: (data, sessionId) => holdService.create(data, sessionId),
  confirmHold,
  releaseHold: (holdId, sessionId) => holdService.release(holdId, sessionId),
  linkOutcome: async (tx, outcomeId, reservationId) => {
    const { count } = await tx.closureOutcome.updateMany({
      where: { id: outcomeId, rebookedReservationId: null },
      data: { rebookedReservationId: reservationId },
    });
    return count === 1;
  },
};
