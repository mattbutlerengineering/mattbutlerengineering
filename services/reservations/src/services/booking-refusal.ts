/**
 * Why a booking write (staff create, update, walk-in, hold create, hold
 * confirm) refused. Services say what happened; `routes/booking-refusal.ts`
 * decides the HTTP answer.
 */
import type { GateRejection } from "./assert-bookable.js";
import { TABLE_NOT_IN_VENUE_DETAIL } from "./table-venue.js";

/**
 * Why a staff write failed, for the hospitality app to word in the staff member's language
 * (`staffRefusal.*` in its catalogs). The `detail` sentence is English only.
 */
export type StaffRefusalCode =
  | "slot-taken"
  | "booking-changed"
  | "booking-busy"
  | "table-needed-sooner"
  | "table-not-free"
  | "table-changed"
  | "over-pacing"
  | "party-does-not-fit"
  | "party-was-seated"
  | "payment-settling"
  | "guest-exists"
  | "guest-contact-required"
  | "recovery-case-closed"
  | "team-last-manager"
  | "table-name-taken"
  | "table-in-combination"
  | "combination-name-taken"
  | "combination-too-few-tables"
  | "combination-seats-invalid"
  | "combination-tables-unavailable"
  | "combination-new-tables-unavailable"
  | "combination-has-upcoming"
  | "floor-plan-active"
  | "floor-plan-has-upcoming"
  | "floor-plan-just-booked"
  | "deposit-changed"
  | "deposit-already-done"
  | "deposit-already-charged"
  | "deposit-not-possible";

export type BookingRefusal =
  /** The request itself cannot be applied. */
  | { kind: "invalid_request"; detail: string }
  /** The slot or table cannot be had (conflict, pacing, window, nothing free). */
  | { kind: "unavailable"; detail: string; code?: StaffRefusalCode }
  | { kind: "party_does_not_fit"; detail: string }
  /** The availability gate refused the slot. */
  | { kind: "gate_rejected"; rejection: GateRejection }
  | { kind: "table_not_in_venue" }
  | { kind: "venue_not_found" }
  | { kind: "reservation_not_found" }
  | { kind: "waitlist_party_not_waiting" }
  | { kind: "hold_not_found" }
  | { kind: "hold_session_mismatch" }
  | { kind: "hold_expired" }
  | { kind: "payment_required" }
  | { kind: "member_required" }
  | { kind: "member_cap_reached" }
  | { kind: "member_suspended" };

/** The failure arm every booking-write result shares. */
export interface Refused {
  success: false;
  refusal: BookingRefusal;
}

export function refused(refusal: BookingRefusal): Refused {
  return { success: false, refusal };
}

type FixedKind = Exclude<BookingRefusal, { detail: string } | { kind: "gate_rejected" }>["kind"];

const FIXED_DETAIL: Record<FixedKind, string> = {
  table_not_in_venue: TABLE_NOT_IN_VENUE_DETAIL,
  venue_not_found: "Venue not found",
  reservation_not_found: "Reservation not found",
  waitlist_party_not_waiting: "Waitlist party is no longer waiting",
  hold_not_found: "Hold not found",
  hold_session_mismatch: "Session ID does not match the hold",
  hold_expired: "Hold has expired",
  payment_required: "The deposit must be authorised before this booking can be confirmed",
  member_required: "A valid member link for this email is required to book this time",
  member_cap_reached: "This member has reached the weekly limit for early bookings",
  member_suspended: "Early booking is paused for this member; please book in the public window",
};

/** The sentence for a refusal. A gate rejection is worded by `gateProblem` instead. */
export function refusalDetail(refusal: Exclude<BookingRefusal, { kind: "gate_rejected" }>): string {
  return "detail" in refusal ? refusal.detail : FIXED_DETAIL[refusal.kind];
}
