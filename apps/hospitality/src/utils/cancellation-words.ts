import type { TFunction } from "i18next";
import type { Reservation } from "@mbe/types";
import { specialRequestsText } from "./reservation-display.js";

const REASON_KEYS = {
  guest_cancelled: "timeline.cancel.reasons.guestCancelled",
  no_show: "timeline.cancel.reasons.noShow",
  restaurant_cancelled: "timeline.cancel.reasons.restaurantCancelled",
  other: "timeline.cancel.reasons.other",
  venue_closure: "timeline.details.venueClosed",
} as const;

const isReasonKey = (value: string): value is keyof typeof REASON_KEYS =>
  Object.hasOwn(REASON_KEYS, value);

type Cancelled = Pick<Reservation, "status" | "cancellationReason" | "cancellationNote">;

/** Anything staff should read about why a booking was cancelled. System codes are left out. */
export function cancellationParts(reservation: Cancelled): {
  reason: string | null;
  note: string | null;
} {
  if (reservation.status !== "CANCELLED") return { reason: null, note: null };
  const reason = specialRequestsText(reservation.cancellationReason);
  const isSystemCode = reason !== null && !isReasonKey(reason) && /^[a-z]+(_[a-z]+)+$/.test(reason);
  return {
    reason: isSystemCode ? null : reason,
    // A closure stores a fixed English note that only repeats the reason.
    note: reason === "venue_closure" ? null : specialRequestsText(reservation.cancellationNote),
  };
}

/** A known reason in words; a reason written in someone's own words stays as it is. */
export function cancellationReasonText(t: TFunction, reason: string): string {
  return isReasonKey(reason) ? t(REASON_KEYS[reason]) : reason;
}
