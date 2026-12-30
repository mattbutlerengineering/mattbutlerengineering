import { randomUUID } from "node:crypto";
import {
  addDays,
  rebookOfferId,
  rebookOffers,
  rebookOffersV2,
  REBOOK_WINDOW_DAYS,
} from "@mbe/availability";
import type { Reservation } from "@mbe/types";
import { bookingWindow } from "./slot-rules.js";
import type { GateRejection } from "./assert-bookable.js";
import type { BookingRefusal } from "./booking-refusal.js";
import { defaultRebookDeps } from "./manage-rebook-deps.js";
import type {
  GuestRefundStatus,
  RebookDeps,
  VenueCancellationDeps,
} from "./manage-rebook-types.js";

export type {
  GuestRefundStatus,
  RebookDeps,
  VenueCancellationDeps,
} from "./manage-rebook-types.js";

/**
 * What the guest manage page needs for a booking the venue cancelled with a
 * closure: the refund status, up to 3 rebook offers (engine `rebookOffers`),
 * and, once the guest has rebooked, the new booking. Offers are computed at
 * read time, so they are as fresh as the page load; the rebook re-checks the
 * slot through the booking gate.
 *
 * Venue scope: the caller is inside `runWithVenueContext` (`manageTokenScoped`).
 */

/** `id` is {@link rebookOfferId}, the value a `rebook=` manage-link parameter carries. */
export interface RebookOffer {
  id: string;
  date: string;
  startTime: string;
}

export interface VenueCancellation {
  refundStatus: GuestRefundStatus;
  /** The reservation's service date (YYYY-MM-DD): the day the venue was closed for this guest. */
  closureDate: string;
  /** The Manager's guest message for the closure; shown to the guest as plain text. */
  closureMessage: string | null;
  offers: RebookOffer[];
  /** The guest's new booking, while it stands. Once they have rebooked, `offers` stays empty. */
  rebooked: { reservationId: string; startTime: string } | null;
}

async function currentOffers(
  reservation: Reservation,
  venueId: string,
  now: Date,
  deps: Pick<RebookDeps, "loadSnapshot">
): Promise<RebookOffer[]> {
  // Probe the timezone-free window generously; the engine applies the exact 14-day rule.
  const today = now.toISOString().slice(0, 10);
  const { snapshot, snapshotV2, venueSettings } = await deps.loadSnapshot(
    venueId,
    addDays(today, -1),
    addDays(today, REBOOK_WINDOW_DAYS + 1),
    now
  );
  const timezone = snapshotV2 ? snapshotV2.timezone : snapshot.timezone;
  const { earliest, latestLocalDate } = bookingWindow(venueSettings, now, timezone);
  const req = { startTime: new Date(reservation.startTime), partySize: reservation.partySize };
  const result = snapshotV2
    ? rebookOffersV2(snapshotV2, req, now, { earliest, latestLocalDate })
    : rebookOffers(snapshot, req, now, { earliest, latestLocalDate });
  return result.kind === "offers"
    ? result.slots.map((slot) => ({
        id: rebookOfferId(slot.start),
        date: slot.serviceDate,
        startTime: slot.start.toISOString(),
      }))
    : [];
}

export async function loadVenueCancellation(
  reservation: Reservation,
  venueId: string,
  now: Date = new Date(),
  deps: VenueCancellationDeps = defaultRebookDeps
): Promise<VenueCancellation | null> {
  if (reservation.status !== "CANCELLED") return null;
  const outcome = await deps.findCancelOutcome(reservation.id, venueId);
  if (!outcome) return null;
  const { refund: refundStatus } = outcome;
  const closure = {
    refundStatus,
    closureDate: reservation.date,
    closureMessage: outcome.guestMessage,
  };

  if (outcome.rebookedReservationId) {
    const rebooked = await deps.findRebooked(outcome.rebookedReservationId);
    return {
      ...closure,
      offers: [],
      rebooked: rebooked
        ? { reservationId: rebooked.id, startTime: rebooked.startTime.toISOString() }
        : null,
    };
  }

  // A deposit venue gets no one-tap offers: the guest goes through the widget's payment step.
  if (await deps.requiresDeposit(venueId, reservation)) {
    return { ...closure, offers: [], rebooked: null };
  }
  // Nor does an experience: these times would book an ordinary table (#14401).
  if (outcome.experience) return { ...closure, offers: [], rebooked: null };
  const offers = await currentOffers(reservation, venueId, now, deps);
  return { ...closure, offers, rebooked: null };
}

export type RebookResult =
  | { ok: true; reservation: Reservation }
  | {
      ok: false;
      reason:
        | "not-rebookable"
        | "already-rebooked"
        | "deposit-required"
        | "offer-unavailable"
        | "slot-taken";
    }
  | { ok: false; reason: "rejected"; rejection: GateRejection };

class AlreadyRebookedError extends Error {}

/** The guest sees a gate verdict as such; every other refusal means the time is gone. */
function rebookRefusal(refusal: BookingRefusal): RebookResult {
  return refusal.kind === "gate_rejected"
    ? { ok: false, reason: "rejected", rejection: refusal.rejection }
    : { ok: false, reason: "slot-taken" };
}

/**
 * Rebooks a venue-cancelled booking into one of its current offers: re-checks
 * the slot through the booking gate (hold create, then the confirm's gate under
 * the table lock), creates the reservation with the original guest's name,
 * email, phone, language and booking site, and sets `ClosureOutcome.rebookedReservationId` in the same
 * transaction as the reservation insert. A venue that would need a deposit is
 * refused, because the server never collects one on this path.
 */
export async function rebookVenueCancelled(
  reservation: Reservation,
  venueId: string,
  offerId: string,
  now: Date,
  deps: RebookDeps = defaultRebookDeps
): Promise<RebookResult> {
  if (reservation.status !== "CANCELLED") return { ok: false, reason: "not-rebookable" };
  const outcome = await deps.findCancelOutcome(reservation.id, venueId);
  if (!outcome) return { ok: false, reason: "not-rebookable" };
  if (outcome.rebookedReservationId) return { ok: false, reason: "already-rebooked" };
  if (await deps.requiresDeposit(venueId, reservation)) {
    return { ok: false, reason: "deposit-required" };
  }

  if (outcome.experience) return { ok: false, reason: "offer-unavailable" };
  const offers = await currentOffers(reservation, venueId, now, deps);
  const offer = offers.find((o) => o.id === offerId);
  if (!offer) return { ok: false, reason: "offer-unavailable" };

  const sessionId = randomUUID();
  const slot = {
    venueId,
    date: offer.date,
    time: offer.startTime,
    partySize: reservation.partySize,
  };
  // The offers do not look at sections, so a full one falls back to any table (#14402).
  const sectionId = reservation.preferredSectionId;
  const inSection = sectionId ? await deps.createHold({ ...slot, sectionId }, sessionId) : null;
  const held = inSection?.success ? inSection : await deps.createHold(slot, sessionId);
  if (!held.success) return rebookRefusal(held.refusal);

  try {
    const confirmed = await deps.confirmHold({
      holdId: held.hold.id,
      sessionId,
      venueId,
      guestDetails: {
        guestName: reservation.guestName ?? undefined,
        guestEmail: reservation.guestEmail ?? undefined,
        guestPhone: reservation.guestPhone ?? undefined,
        guestId: reservation.guestId ?? undefined,
        notes: reservation.notes ?? undefined,
        occasion: reservation.occasion ?? undefined,
        seatingPreference: reservation.seatingPreference ?? undefined,
      },
      // Later messages about the new booking keep the guest's language and brand.
      locale: outcome.locale,
      originHost: reservation.originHost ?? null,
      inTransaction: async (tx, newReservationId) => {
        if (!(await deps.linkOutcome(tx, outcome.id, newReservationId))) {
          throw new AlreadyRebookedError();
        }
      },
    });
    if (confirmed.success) return { ok: true, reservation: confirmed.reservation };
    await Promise.resolve(deps.releaseHold(held.hold.id, sessionId)).catch(() => false);
    return rebookRefusal(confirmed.refusal);
  } catch (err) {
    // The transaction rolled back, so the hold survives; free it.
    await Promise.resolve(deps.releaseHold(held.hold.id, sessionId)).catch(() => false);
    if (err instanceof AlreadyRebookedError) return { ok: false, reason: "already-rebooked" };
    throw err;
  }
}
